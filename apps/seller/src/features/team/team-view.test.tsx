import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SELLER_MEMBER_ROLE_PRESETS, type SellerTeam } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { TeamView } from './team-view';

const id = (n: number) => `0193a000-0000-7000-8000-00000000000${n}`;
const NOW = '2026-12-25T10:00:00.000Z';

function team(over: Partial<SellerTeam> = {}): SellerTeam {
  return {
    ownerEmail: 'owner@shop.test',
    maxMembers: 10,
    members: [
      {
        id: id(1),
        email: 'anna@shop.test',
        role: 'orders',
        permissions: [...SELLER_MEMBER_ROLE_PRESETS.orders],
        joinedAt: NOW,
        updatedAt: NOW,
      },
    ],
    invites: [
      {
        id: id(2),
        email: 'ben@shop.test',
        role: 'finance',
        permissions: ['seller:finance:read'],
        expiresAt: NOW,
        expired: true,
        createdAt: NOW,
      },
    ],
    ...over,
  };
}

type Reply = { status?: number; body: unknown };
const replies = new Map<string, Reply[]>();
const calls: { key: string; body: unknown }[] = [];
const on = (key: string, ...list: Reply[]) => replies.set(key, list);
const activity = (actions: string[], nextCursor: string | null = null): Reply => ({
  body: {
    data: actions.map((action, i) => ({
      id: id(i + 3),
      actorEmail: 'anna@shop.test',
      isOwner: false,
      action,
      targetType: 'sub_order',
      targetId: id(9),
      createdAt: NOW,
    })),
    meta: { nextCursor },
  },
});
const failure = (status: number, code: string): Reply => ({ status, body: { error: { code } } });

beforeEach(() => {
  replies.clear();
  calls.length = 0;
  on('GET /team/activity', activity([]));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url.replace('/api/seller', '')}`;
      calls.push({ key, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      const list = replies.get(key) ?? [];
      const next = list.length > 1 ? list.shift() : list[0];
      if (!next) throw new TypeError(`no reply for ${key}`);
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const view = (initialTeam: SellerTeam | null = team(), canGrant = true) =>
  renderSeller(<TeamView locale="en" initialTeam={initialTeam} canGrant={canGrant} />);
const callsTo = (key: string) => calls.filter((c) => c.key === key);

describe('TeamView', () => {
  it('lists the owner, members and invites; an expired invite takes no place', async () => {
    view();
    expect(screen.getByText('owner@shop.test')).toBeInTheDocument();
    expect(screen.getByTestId('team-member')).toHaveTextContent('Orders');
    const invite = screen.getByTestId('team-invite');
    expect(invite).toHaveTextContent('Expired');
    expect(invite).toHaveTextContent('Own access');
    expect(screen.getByTestId('team-count')).toHaveTextContent('1 of 10');
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('checks the email, sends one invite on a double click and closes', async () => {
    on('POST /team/invites', { status: 201, body: { data: team() } });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Invite a person' }));
    const dialog = screen.getByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Send invite' });
    fireEvent.click(send);
    expect(within(dialog).getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(callsTo('POST /team/invites')).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText('Email address'), {
      target: { value: 'cleo@shop.test' },
    });
    fireEvent.click(within(dialog).getByLabelText('Messages, reviews and questions'));
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callsTo('POST /team/invites').map((c) => c.body)).toEqual([
      {
        email: 'cleo@shop.test',
        role: 'orders',
        permissions: [
          'seller.order:fulfil',
          'seller:shipments:manage',
          'seller:returns:manage',
          'seller:messages:reply',
        ],
      },
    ]);
  });

  it('a change made meanwhile: shows the fresh values and says so', async () => {
    const [anna] = team().members;
    const later = '2026-12-25T11:00:00.000Z';
    const fresh = team({
      members: [
        {
          ...anna!,
          role: 'support',
          permissions: ['seller:messages:reply'],
          updatedAt: later,
        },
      ],
    });
    on(`PATCH /team/members/${id(1)}`, failure(409, 'CONFLICT'), { body: { data: fresh } });
    on('GET /team', { body: { data: fresh } });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Change access of anna@shop.test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Somebody changed this meanwhile/)).toBeInTheDocument();
    expect(screen.getByLabelText('Orders')).not.toBeChecked();
    expect(screen.getByLabelText('Messages, reviews and questions')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callsTo(`PATCH /team/members/${id(1)}`).at(-1)?.body).toMatchObject({
      role: 'support',
      expectedUpdatedAt: later,
    });
  });

  it('removes a member only after the question', async () => {
    on(`DELETE /team/members/${id(1)}`, { body: { data: team({ members: [] }) } });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Remove anna@shop.test' }));
    expect(callsTo(`DELETE /team/members/${id(1)}`)).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Nobody else works in your shop yet.')).toBeInTheDocument();
  });

  it('a suspended shop: people can be removed, not invited or changed', () => {
    view(team(), false);
    expect(screen.queryByRole('button', { name: 'Invite a person' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change access/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /again/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove anna@shop.test' })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Cancel the invite for ben@shop.test' }),
    ).toBeEnabled();
  });

  it('not read on the server: reads it itself, and a failure can be tried again', async () => {
    on('GET /team', failure(500, 'INTERNAL'), { body: { data: team() } });
    view(null);
    expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Try again' });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    expect(await screen.findByTestId('team-member')).toBeInTheDocument();
    expect(callsTo('GET /team')).toHaveLength(2);
  });

  it('activity: skips empty pages, names every action, and loads more until the end', async () => {
    on('GET /team/activity', activity([], id(7)));
    on(`GET /team/activity?cursor=${id(7)}`, activity(['offer.create', 'new.thing'], id(8)));
    on(`GET /team/activity?cursor=${id(8)}`, activity(['orders.suborder_packed']));
    view();
    expect(await screen.findByText(/Added an offer/)).toBeInTheDocument();
    expect(screen.getByText(/Other change in the shop/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText(/Packed an order/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});
