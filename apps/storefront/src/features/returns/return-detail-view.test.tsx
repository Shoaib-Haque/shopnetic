import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { BuyerReturnView } from '@shopnetic/contracts';
import ordersMessages from '../../../messages/en/orders.json';
import { ReturnDetailView } from './return-detail-view';

const breakdown = {
  itemsMinor: 1699,
  itemTaxMinor: 147,
  shippingMinor: 499,
  shippingTaxMinor: 0,
  pickupFeeMinor: 0,
  walletPartMinor: 2345,
  totalMinor: 2345,
};

function view(over: Partial<BuyerReturnView> = {}): BuyerReturnView {
  return {
    id: '01950000-0000-7000-8000-000000000001',
    returnNumber: 'RT-261214-AAAAAA',
    orderId: '01950000-0000-7000-8000-000000000002',
    subOrderId: '01950000-0000-7000-8000-000000000003',
    status: 'refunded',
    resolution: 'replace',
    reasonKind: 'seller_fault',
    pickupFeeMinor: 0,
    pickupFeePayer: 'seller',
    sellerDeadlineAt: null,
    escalationDeadlineAt: null,
    approvedAt: null,
    pickedUpAt: null,
    receivedAt: null,
    decidedAt: null,
    closedAt: null,
    cancelledAt: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    way: 'own_staff',
    carrierLabels: [],
    lines: [],
    events: [],
    canEscalate: false,
    refundBreakdown: breakdown,
    ...over,
  };
}

async function renderView(data: BuyerReturnView) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ data }), { status: 200 }),
  );
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <ReturnDetailView locale="en" returnNumber={data.returnNumber} />
    </NextIntlClientProvider>,
  );
  await screen.findByText('RT-261214-AAAAAA', { exact: false });
}

describe('ReturnDetailView refund box (plan/47 RT5 review fixes)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('a replacement return refunded instead shows the refund and where it went', async () => {
    await renderView(
      view({
        refund: {
          status: 'succeeded',
          amountMinor: 2345,
          walletMinor: 2345,
          failureCode: null,
          succeededAt: '2026-12-14T09:09:42.000Z',
        },
      }),
    );
    expect(screen.getByText('Refund')).toBeTruthy();
    expect(screen.getByText('Refund total')).toBeTruthy();
    expect(screen.queryByText('Estimated refund')).toBeNull();
    expect(screen.getByTestId('return-refund-state').textContent).toContain(
      'We added $23.45 to your Shopnetic wallet',
    );
  });

  it('a replacement on its way shows no refund box', async () => {
    await renderView(view({ status: 'replacement_sent', refund: null }));
    expect(screen.queryByTestId('return-refund-state')).toBeNull();
    expect(screen.queryByText('$23.45')).toBeNull();
  });

  it('a rejected refund return shows no estimate', async () => {
    await renderView(view({ resolution: 'refund', status: 'rejected', refund: null }));
    expect(screen.queryByText('$23.45')).toBeNull();
  });

  it('cancel fails with 500: its own message, the return stays', async () => {
    const data = view({ resolution: 'refund', status: 'approved', refund: null });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data }), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }));
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
        <ReturnDetailView locale="en" returnNumber={data.returnNumber} />
      </NextIntlClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel return' }));
    expect(await screen.findByText('Could not cancel this return. Please try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel return' })).toBeTruthy();
  });

  it('an approved refund return still shows the estimate', async () => {
    await renderView(view({ resolution: 'refund', status: 'approved', refund: null }));
    expect(screen.getByText('$23.45')).toBeTruthy();
    expect(screen.getByText('Estimated refund')).toBeTruthy();
  });
});
