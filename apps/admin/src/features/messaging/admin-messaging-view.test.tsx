import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminThreadDetail, MessageView } from '@shopnetic/contracts';
import messages from '../../../messages/en/messaging.json';
import { AccountRestrictionCard } from './account-restriction-card';
import { AdminMessagingView } from './admin-messaging-view';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));

const uuid = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const threadId = uuid(1);

const msg = (n: number, over: Partial<MessageView>): MessageView => ({
  id: uuid(n),
  threadId,
  senderKind: 'buyer',
  senderAccountId: uuid(2),
  body: null,
  product: null,
  returnRef: null,
  systemKind: null,
  attachments: [],
  createdAt: '2026-12-15T09:00:00.000Z',
  ...over,
});

const detail: AdminThreadDetail = {
  thread: {
    id: threadId,
    kind: 'order',
    buyerAccountId: uuid(2),
    buyerName: 'Sara Buyer',
    buyerEmail: 'sara@test.local',
    sellerId: uuid(3),
    sellerAccountId: uuid(4),
    shopName: 'Apex',
    orderNumber: 'SN-1',
    lastMessageAt: '2026-12-15T09:00:00.000Z',
    lockedAt: null,
    lockedReason: null,
  },
  messages: [
    msg(12, {
      senderKind: 'system',
      senderAccountId: null,
      systemKind: 'return_requested',
      returnRef: { id: uuid(9), returnNumber: 'RT-1', status: 'requested' },
    }),
    msg(11, { senderKind: 'seller', body: 'Rude answer' }),
    msg(10, {
      body: 'Hello',
      attachments: [
        {
          id: uuid(20),
          storageKey: 'messages/x/a.pdf',
          mime: 'application/pdf',
          bytes: 5,
          width: null,
          height: null,
          originalName: 'a.pdf',
          viewUrl: '',
          createdAt: '2026-12-15T09:00:00.000Z',
        },
      ],
    }),
  ],
  nextCursor: null,
  buyerRestriction: null,
  sellerRestriction: null,
  reportedMessageIds: [uuid(11)],
};

type Reply = { status?: number; data?: unknown; code?: string; meta?: unknown };
let routes: Array<[RegExp, (body: unknown) => Reply | Promise<Reply>]>;
const calls: Array<{ url: string; method: string; body: unknown }> = [];

function reply(r: Reply) {
  const status = r.status ?? 200;
  const body = status < 400 ? { data: r.data } : { error: { code: r.code ?? 'X', message: 'raw' } };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const renderView = (canInvestigate: boolean) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AdminMessagingView locale="en" canInvestigate={canInvestigate} />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  params = new URLSearchParams();
  calls.length = 0;
  routes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url: input, method: init?.method ?? 'GET', body });
      const route = routes.find(([re]) => re.test(input));
      if (!route) throw new Error(`no route for ${input}`);
      return reply(await route[1](body));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AdminMessagingView (plan/48 MS-T20)', () => {
  it('searches only when asked, and needs a reason before it opens a conversation', async () => {
    routes = [
      [/\/threads\?/, () => ({ data: { items: [detail.thread], nextCursor: null } })],
      [/\/view$/, () => ({ data: detail })],
    ];
    renderView(true);
    expect(screen.getByText('Search to find conversations.')).toBeTruthy();
    expect(calls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Search conversations'), { target: { value: 'sara' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sara Buyer · Apex/ }));
    expect(calls.filter((c) => c.url.endsWith('/view'))).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Reason for opening'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }));
    expect(screen.getByRole('alert').textContent).toContain('at least 5');
    fireEvent.change(screen.getByLabelText('Reason for opening'), {
      target: { value: 'Fraud case 12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }));
    await screen.findByText('Rude answer');
    const view = calls.find((c) => c.url.endsWith('/view'));
    expect(view).toMatchObject({ method: 'POST', body: { reason: 'Fraud case 12' } });
    // The reason is not in any URL.
    expect(calls.some((c) => c.url.includes('Fraud'))).toBe(false);
  });

  it('a report link opens once without a reason, marks the message, and hides search', async () => {
    params = new URLSearchParams({ threadId });
    routes = [[/\/view$/, () => ({ data: detail })]];
    const { rerender } = renderView(false);
    expect(screen.getByTestId('thread-skeleton')).toBeTruthy();
    const marked = await screen.findByTestId('reported-message');
    expect(within(marked).getByText('Rude answer')).toBeTruthy();
    expect(screen.getByText('Return RT-1 requested')).toBeTruthy();
    expect(screen.queryByLabelText('Search conversations')).toBeNull();
    rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AdminMessagingView locale="en" canInvestigate={false} />
      </NextIntlClientProvider>,
    );
    expect(calls).toHaveLength(1);
  });

  it('shows a clear text for 404, 500 and offline, never the server text', async () => {
    params = new URLSearchParams({ threadId });
    let status = 404;
    routes = [[/\/view$/, () => ({ status, code: 'NOT_FOUND' })]];
    renderView(false);
    expect((await screen.findByRole('alert')).textContent).toContain('not found');
    status = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Something went wrong. Try again.');
    expect(screen.queryByText('raw')).toBeNull();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('You are offline. Reconnect and try again.');
    online.mockRestore();
  });

  it('locks and warns with a note, without opening the conversation again', async () => {
    params = new URLSearchParams({ threadId });
    let release: (r: Reply) => void = () => undefined;
    routes = [
      [/\/view$/, () => ({ data: detail })],
      [/\/lock$/, () => new Promise<Reply>((resolve) => (release = resolve))],
      [
        /\/warn$/,
        () => ({
          status: 201,
          data: msg(13, {
            senderKind: 'system',
            systemKind: 'staff_warning_seller',
            body: 'Stay polite',
          }),
        }),
      ],
    ];
    renderView(false);
    const lock = await screen.findByRole('button', { name: 'Lock conversation' });
    fireEvent.click(lock);
    expect(screen.getByText('Write at least 5 characters.')).toBeTruthy();
    const note = screen.getByLabelText('Note for the action');
    fireEvent.change(note, { target: { value: 'Threats in chat' } });
    fireEvent.click(lock);
    fireEvent.click(lock);
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/lock'))).toHaveLength(1));
    release({
      data: { lockedAt: '2026-12-15T10:00:00.000Z', lockedReason: 'Threats in chat' },
    });
    await screen.findByText('Lock reason: Threats in chat');

    fireEvent.change(note, { target: { value: 'Stay polite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Warn seller' }));
    await screen.findByText('Staff warning (only the seller sees it):');
    expect(calls.filter((c) => c.url.endsWith('/view'))).toHaveLength(1);
  });

  it('opens a file through its own call, with the same reason rule', async () => {
    params = new URLSearchParams({ threadId });
    const openWindow = vi.fn();
    vi.stubGlobal('open', openWindow);
    routes = [
      [
        /\/attachments\/.*\/view$/,
        () => ({
          data: { url: 'http://localhost:4000/admin/v1/storage/view?key=k', mime: 'image/png' },
        }),
      ],
      [/\/view$/, () => ({ data: detail })],
    ];
    renderView(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Open a.pdf' }));
    await waitFor(() =>
      expect(openWindow).toHaveBeenCalledWith(
        '/api/admin/storage/view?key=k',
        '_blank',
        'noopener,noreferrer',
      ),
    );
  });
});

describe('AccountRestrictionCard (plan/48 MS-P9)', () => {
  const renderCard = () =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AccountRestrictionCard accountId={uuid(2)} locale="en" />
      </NextIntlClientProvider>,
    );
  const active = {
    id: uuid(30),
    accountId: uuid(2),
    reason: 'Rude messages',
    until: null,
    createdAt: '2026-12-15T09:00:00.000Z',
  };

  it('restricts, shows the running restriction, then lifts it', async () => {
    routes = [
      [/\/lift$/, () => ({ data: { active: null } })],
      [/\/restrictions$/, () => ({ status: 201, data: { active } })],
      [/\/restrictions\//, () => ({ data: { active: null } })],
    ];
    renderCard();
    await screen.findByText('Can send');
    fireEvent.click(screen.getByRole('button', { name: 'Restrict messaging' }));
    expect(screen.getByRole('alert').textContent).toContain('at least 5');
    const reason = () => screen.getByLabelText('Reason (only staff see it)');
    fireEvent.change(reason(), { target: { value: 'Rude messages' } });
    fireEvent.click(screen.getByRole('button', { name: 'Restrict messaging' }));
    await screen.findByText('Restricted');
    expect(screen.getByText('Until staff lift it')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      accountId: uuid(2),
      duration: '7d',
      reason: 'Rude messages',
    });
    fireEvent.change(reason(), { target: { value: 'Said sorry' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lift restriction' }));
    await screen.findByText('Can send');
  });

  it('a load failure can be retried; staff without the permission see nothing', async () => {
    let status = 500;
    routes = [[/\/restrictions\//, () => ({ status, data: { active: null } })]];
    renderCard();
    await screen.findByRole('alert');
    status = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Can send');
    cleanup();
    status = 403;
    renderCard();
    await waitFor(() => expect(screen.queryByTestId('messaging-restriction-card')).toBeNull());
  });
});
