import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import ordersMessages from '../../../messages/en/orders.json';
import { AdminReturnsView } from './admin-returns-view';

vi.mock('@/features/admin-api/client', async () => {
  const actual = await vi.importActual<typeof import('@/features/admin-api/client')>(
    '@/features/admin-api/client',
  );
  return { ...actual, adminApi: vi.fn() };
});
vi.mock('@/features/deliveries/admin-api', () => ({
  fetchDeliveryStaff: vi.fn(async () => [
    { id: '01950000-0000-7000-8000-0000000000d1', email: 'driver1@shopnetic.test' },
  ]),
}));

import { adminApi, AdminApiError } from '@/features/admin-api/client';
const api = vi.mocked(adminApi);

const row = {
  id: '01950000-0000-7000-8000-000000000201',
  returnNumber: 'RT-261214-RRRRRR',
  orderNumber: 'SN-261214-OOOOOO',
  subOrderId: '01950000-0000-7000-8000-000000000202',
  buyerAccountId: '01950000-0000-7000-8000-000000000209',
  sellerId: '01950000-0000-7000-8000-000000000208',
  sellerName: 'Acme Goods',
  status: 'approved',
  resolution: 'refund',
  reasonKind: 'changed_mind',
  itemCount: 1,
  firstItemTitle: 'Mug',
  firstReason: 'no_longer_needed',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
};

function detail(over: Record<string, unknown> = {}) {
  return {
    ...row,
    orderId: '01950000-0000-7000-8000-000000000203',
    pickupFeeMinor: 499,
    pickupFeePayer: 'buyer',
    sellerDeadlineAt: null,
    escalationDeadlineAt: null,
    disputeId: null,
    refundId: null,
    walletEntryId: null,
    replacementSubOrderId: null,
    approvedAt: null,
    pickedUpAt: null,
    receivedAt: null,
    decidedAt: null,
    closedAt: null,
    cancelledAt: null,
    lines: [],
    events: [
      {
        id: '01950000-0000-7000-8000-000000000211',
        type: 'return.escalated',
        actorType: 'buyer',
        payload: {},
        createdAt: '2026-12-14T11:00:00.000Z',
      },
    ],
    refunds: [
      {
        id: '01950000-0000-7000-8000-000000000221',
        status: 'succeeded',
        amountMinor: 1661,
        walletMinor: 0,
        createdAt: '2026-12-14T12:00:00.000Z',
      },
    ],
    actions: { cancel: true, forceAccept: false, reassign: true },
    ...over,
  };
}

function renderView(canManage: boolean) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <AdminReturnsView locale="en" canManage={canManage} />
    </NextIntlClientProvider>,
  );
}

async function openDetail() {
  fireEvent.click(await screen.findByText(row.returnNumber));
  await screen.findByTestId('admin-return-summary');
}

describe('AdminReturnsView RT5 console (RT-T22)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  });
  afterEach(cleanup);

  it('date filters go to the list query', async () => {
    api.mockImplementation(async () => ({ data: [row], meta: { nextCursor: null } }));
    renderView(false);
    await screen.findByText(row.returnNumber);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-14' } });
    await waitFor(() =>
      expect(api.mock.calls.some(([p]) => p.includes('from=2026-12-01&to=2026-12-14'))).toBe(true),
    );
  });

  it('detail: timeline, refunds with the ledger link, order link; read-only staff get no actions', async () => {
    api.mockImplementation(async (path: string) =>
      path.startsWith('/returns?') ? { data: [row], meta: { nextCursor: null } } : detail(),
    );
    renderView(false);
    await openDetail();
    expect(screen.getByText('Escalated by the buyer')).toBeInTheDocument();
    expect(screen.getByTestId('admin-return-refunds').textContent).toContain('$16.61');
    expect(
      screen.getByRole('link', { name: 'Seller escrow in the ledger' }).getAttribute('href'),
    ).toContain(`account=${encodeURIComponent(`escrow:${row.sellerId}`)}`);
    expect(screen.getByRole('link', { name: row.orderNumber }).getAttribute('href')).toContain(
      '/orders/01950000-0000-7000-8000-000000000203',
    );
    expect(screen.queryByTestId('return-actions')).toBeNull();
  });

  it('a wallet refund says wallet, not card, and shows no raw refund id', async () => {
    api.mockImplementation(async (path: string) =>
      path.startsWith('/returns?')
        ? { data: [row], meta: { nextCursor: null } }
        : detail({
            refund: {
              status: 'succeeded',
              amountMinor: 1845,
              walletMinor: 1845,
              failureCode: null,
              succeededAt: '2026-12-14T12:00:00.000Z',
            },
            refunds: [
              {
                id: '01950000-0000-7000-8000-000000000221',
                status: 'succeeded',
                amountMinor: 1845,
                walletMinor: 1845,
                createdAt: '2026-12-14T12:00:00.000Z',
              },
            ],
          }),
    );
    renderView(false);
    await openDetail();
    expect(screen.getByTestId('admin-return-refund').textContent).toContain(
      'Refunded $18.45 to the Shopnetic wallet',
    );
    expect(screen.getByTestId('admin-return-refund').textContent).not.toContain('to the card');
    expect(screen.getByTestId('admin-return-refunds').textContent).not.toContain('01950000');
  });

  it('the trip line shows only while a driver trip exists', async () => {
    api.mockImplementation(async (path: string) =>
      path.startsWith('/returns?') ? { data: [row], meta: { nextCursor: null } } : detail(),
    );
    renderView(false);
    await openDetail();
    expect(screen.getByTestId('admin-return-trip').textContent).toContain('Buyer to seller');
    cleanup();

    api.mockImplementation(async (path: string) =>
      path.startsWith('/returns?')
        ? { data: [row], meta: { nextCursor: null } }
        : detail({ status: 'refunded' }),
    );
    renderView(false);
    await openDetail();
    expect(screen.queryByTestId('admin-return-trip')).toBeNull();
  });

  it('cancel: a double click posts once, with the reason', async () => {
    let release: (v: unknown) => void = () => {};
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.startsWith('/returns?')) return { data: [row], meta: { nextCursor: null } };
      if (init?.method === 'POST') return new Promise((r) => (release = r));
      return detail();
    });
    renderView(true);
    await openDetail();
    expect(screen.queryByRole('button', { name: 'Accept as lost' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel return' }));
    fireEvent.change(screen.getByLabelText('Reason (shown in the audit log)'), {
      target: { value: 'Buyer asked by phone' },
    });
    const confirm = screen.getAllByRole('button', { name: 'Cancel return' }).at(-1);
    if (!confirm) throw new Error('no confirm');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    const posts = api.mock.calls.filter(([, i]) => i?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toEqual([
      `/returns/${row.returnNumber}/cancel`,
      {
        method: 'POST',
        body: { expectedUpdatedAt: row.updatedAt, reason: 'Buyer asked by phone' },
      },
    ]);
    release(
      detail({
        status: 'cancelled',
        actions: { cancel: false, forceAccept: false, reassign: false },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('return-actions')).toBeNull());
    // The row follows its return; the list is not loaded again (RV-40).
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(1);
    expect(api.mock.calls.filter(([path]) => path.startsWith('/returns?'))).toHaveLength(1);
  });

  it('a 500 keeps the text; offline sends nothing', async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.startsWith('/returns?')) return { data: [row], meta: { nextCursor: null } };
      if (init?.method === 'POST') throw new AdminApiError('INTERNAL', 500);
      return detail();
    });
    renderView(true);
    await openDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel return' }));
    const field = screen.getByLabelText('Reason (shown in the audit log)');
    fireEvent.change(field, { target: { value: 'Buyer asked by phone' } });
    const confirm = screen.getAllByRole('button', { name: 'Cancel return' }).at(-1);
    if (!confirm) throw new Error('no confirm');
    fireEvent.click(confirm);
    expect(await screen.findByText(/Your text is kept/)).toBeInTheDocument();
    expect(field).toHaveValue('Buyer asked by phone');

    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
    const before = api.mock.calls.filter(([, i]) => i?.method === 'POST').length;
    fireEvent.click(confirm);
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(api.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(before);
  });

  it('reassign lists the drivers and sends the chosen one', async () => {
    api.mockImplementation(async (path: string) =>
      path.startsWith('/returns?') ? { data: [row], meta: { nextCursor: null } } : detail(),
    );
    renderView(true);
    await openDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Reassign trip' }));
    await screen.findByRole('option', { name: 'driver1@shopnetic.test' });
    fireEvent.change(screen.getByLabelText('Driver'), {
      target: { value: '01950000-0000-7000-8000-0000000000d1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reassign' }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(`/returns/${row.returnNumber}/reassign`, {
        method: 'POST',
        body: { staffAccountId: '01950000-0000-7000-8000-0000000000d1', expectedAssignedTo: null },
      }),
    );
  });
});
