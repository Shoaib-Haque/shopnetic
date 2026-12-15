import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { MessageView, ThreadListItem } from '@shopnetic/contracts';
import messages from '../../../messages/en/orders.json';
import { MessagesView } from './messages-view';

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const thread = (n: number, extra: Partial<ThreadListItem> = {}): ThreadListItem => ({
  id: uuid(n),
  kind: 'pre_sale',
  buyerAccountId: uuid(901),
  sellerId: uuid(902),
  subOrderId: null,
  orderNumber: null,
  otherPartyName: `Person ${n}`,
  product: null,
  lastMessageAt: '2026-12-15T09:00:00.000Z',
  lastMessagePreview: `Preview ${n}`,
  unreadCount: 0,
  buyerMuted: false,
  lockedAt: null,
  lockedReason: null,
  updatedAt: '2026-12-15T09:00:00.000Z',
  ...extra,
});

const message = (n: number, threadId: string, extra: Partial<MessageView> = {}): MessageView => ({
  id: uuid(n),
  threadId,
  senderKind: 'seller',
  senderAccountId: null,
  body: `Text ${n}`,
  product: null,
  returnRef: null,
  systemKind: null,
  attachments: [],
  createdAt: '2026-12-15T09:00:00.000Z',
  ...extra,
});

const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });

function mount(answer: (url: URL, method: string) => Response | Promise<Response> | undefined) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    return (await answer(url, init?.method ?? 'GET')) ?? json([]);
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MessagesView locale="en" />
    </NextIntlClientProvider>,
  );
  return fetchMock;
}

const isList = (url: URL) => url.pathname.endsWith('/messaging/threads');

describe('MessagesView inbox', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('keeps a draft with its own conversation and puts the open one in the address', async () => {
    const list = { items: [thread(1), thread(2)], nextCursor: null, totalUnread: 0 };
    mount((url, method) => {
      if (isList(url)) return json(list);
      if (url.pathname.endsWith('/messages') && method === 'GET') {
        const item = list.items.find((t) => url.pathname.includes(t.id));
        return json({ items: [], nextCursor: null, thread: item });
      }
      return undefined;
    });
    const box = () => screen.getByLabelText<HTMLTextAreaElement>('Message');

    fireEvent.click(await screen.findByText('Preview 1'));
    fireEvent.change(box(), { target: { value: 'Only for person 1' } });
    expect(window.location.search).toBe(`?threadId=${uuid(1)}`);

    fireEvent.click(screen.getByText('Preview 2'));
    expect(box().value).toBe('');

    fireEvent.click(screen.getByText('Preview 1'));
    expect(box().value).toBe('Only for person 1');
  });

  it('shows only the conversation opened last when answers arrive out of order', async () => {
    let releaseFirst: (res: Response) => void = () => {};
    const list = { items: [thread(1), thread(2)], nextCursor: null, totalUnread: 0 };
    mount((url) => {
      if (isList(url)) return json(list);
      if (url.pathname.includes(uuid(1))) {
        return new Promise<Response>((resolve) => {
          releaseFirst = resolve;
        });
      }
      if (url.pathname.includes(uuid(2))) {
        return json({ items: [message(52, uuid(2))], nextCursor: null, thread: thread(2) });
      }
      return undefined;
    });
    fireEvent.click(await screen.findByText('Preview 1'));
    fireEvent.click(screen.getByText('Preview 2'));
    await screen.findByText('Text 52');
    releaseFirst(json({ items: [message(51, uuid(1))], nextCursor: null, thread: thread(1) }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Text 51')).toBeNull();
    expect(screen.getByText('Text 52')).toBeTruthy();
  });

  it('reads an unread conversation once and tells the badge and the bell', async () => {
    const updated = vi.fn();
    window.addEventListener('shopnetic:messages-updated', updated);
    const unread = thread(1, { unreadCount: 2 });
    const fetchMock = mount((url) => {
      if (isList(url)) return json({ items: [unread], nextCursor: null, totalUnread: 2 });
      if (url.pathname.endsWith('/messages')) {
        return json({ items: [message(51, uuid(1))], nextCursor: null, thread: unread });
      }
      return undefined;
    });
    fireEvent.click(await screen.findByText('Preview 1'));
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/read'))).toHaveLength(1);
    window.removeEventListener('shopnetic:messages-updated', updated);
  });

  it('reaches conversations after the first page', async () => {
    const all = Array.from({ length: 21 }, (_, i) => thread(i + 1));
    mount((url) => {
      if (!isList(url)) return undefined;
      return url.searchParams.get('cursor')
        ? json({ items: all.slice(20), nextCursor: null, totalUnread: 0 })
        : json({ items: all.slice(0, 20), nextCursor: uuid(20), totalUnread: 0 });
    });
    await screen.findByText('Preview 20');
    expect(screen.queryByText('Preview 21')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more conversations' }));
    await screen.findByText('Preview 21');
    expect(screen.getByText('Preview 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more conversations' })).toBeNull();
  });

  it('links a product card to the product page', async () => {
    const card = message(51, uuid(1), {
      senderKind: 'buyer',
      body: null,
      product: {
        id: uuid(700),
        slug: 'classic-cotton-tee',
        title: 'Classic Cotton Tee',
        imageUrl: null,
        priceMinor: 1999,
        currency: 'USD',
      },
    });
    mount((url) => {
      if (isList(url)) return json({ items: [thread(1)], nextCursor: null, totalUnread: 0 });
      if (url.pathname.endsWith('/messages')) {
        return json({ items: [card], nextCursor: null, thread: thread(1) });
      }
      return undefined;
    });
    fireEvent.click(await screen.findByText('Preview 1'));
    const link = await screen.findByTestId('message-product-card');
    expect(link.getAttribute('href')).toBe('/en/p/classic-cotton-tee');
  });
});
