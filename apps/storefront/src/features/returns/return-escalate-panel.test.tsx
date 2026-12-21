import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { BuyerReturnView } from '@shopnetic/contracts';
import ordersMessages from '../../../messages/en/orders.json';
import { remainingParts, ReturnEscalatePanel } from './return-escalate-panel';

const now = new Date('2026-12-14T10:00:00.000Z');

function view(over: Partial<BuyerReturnView> = {}): BuyerReturnView {
  return {
    id: '01950000-0000-7000-8000-000000000001',
    returnNumber: 'RT-261214-AAAAAA',
    orderId: '01950000-0000-7000-8000-000000000002',
    subOrderId: '01950000-0000-7000-8000-000000000003',
    status: 'rejected',
    resolution: 'refund',
    reasonKind: 'changed_mind',
    pickupFeeMinor: 499,
    pickupFeePayer: 'buyer',
    sellerDeadlineAt: null,
    escalationDeadlineAt: '2026-12-19T10:00:00.000Z',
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
    canEscalate: true,
    ...over,
  };
}

function renderPanel(data: BuyerReturnView, handlers = { onChanged: vi.fn(), onReload: vi.fn() }) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <ReturnEscalatePanel data={data} locale="en" now={now} {...handlers} />
    </NextIntlClientProvider>,
  );
  return handlers;
}

const messageValue = (): string => {
  const el = screen.getByLabelText('Why do you disagree?');
  return el instanceof HTMLTextAreaElement ? el.value : '';
};

const typeMessage = (text: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Ask Shopnetic to review' }));
  fireEvent.change(screen.getByLabelText('Why do you disagree?'), { target: { value: text } });
};

describe('ReturnEscalatePanel (plan/47 RT5, RT-D11)', () => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('counts down in days, then hours on the last day', () => {
    expect(remainingParts(new Date('2026-12-19T10:00:00Z'), now)).toEqual({
      unit: 'days',
      count: 5,
    });
    expect(remainingParts(new Date('2026-12-14T15:30:00Z'), now)).toEqual({
      unit: 'hours',
      count: 6,
    });
    expect(remainingParts(new Date('2026-12-13T00:00:00Z'), now)).toEqual({
      unit: 'hours',
      count: 0,
    });
    renderPanel(view());
    expect(screen.getByTestId('escalate-deadline').textContent).toContain('5 days left');
  });

  it('hidden when the buyer cannot escalate; a review note while under review', () => {
    renderPanel(view({ canEscalate: false }));
    expect(screen.queryByTestId('return-escalate')).toBeNull();
    cleanup();
    renderPanel(view({ status: 'under_review', canEscalate: false }));
    expect(screen.getByTestId('return-under-review')).toBeTruthy();
  });

  it('a too-short message is not sent', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    renderPanel(view());
    typeMessage('short');
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a double click sends once and hands back the new view', async () => {
    const next = view({ status: 'under_review', canEscalate: false });
    let resolve: (r: Response) => void = () => {};
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>((r) => (resolve = r)));
    const h = renderPanel(view());
    typeMessage('The jacket was never worn.');
    const send = screen.getByRole('button', { name: 'Send for review' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({
      expectedUpdatedAt: '2026-12-12T10:00:00.000Z',
      message: 'The jacket was never worn.',
    });
    resolve(new Response(JSON.stringify({ data: next }), { status: 200 }));
    await waitFor(() => expect(h.onChanged).toHaveBeenCalledWith(next));
  });

  it('a 500 keeps the message and shows an error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }));
    renderPanel(view());
    typeMessage('The jacket was never worn.');
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain(
      'Could not send your request for review.',
    );
    expect(messageValue()).toBe('The jacket was never worn.');
  });

  it('offline shows the connection message, input kept', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    renderPanel(view());
    typeMessage('The jacket was never worn.');
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        ordersMessages.orders.returns.errors.offline,
      ),
    );
    expect(messageValue()).not.toBe('');
  });

  it('409 after the deadline: closed message and a reload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'INVALID_STATE' } }), { status: 409 }),
    );
    const h = renderPanel(view());
    typeMessage('The jacket was never worn.');
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'This return can no longer be sent for review.',
      ),
    );
    expect(h.onReload).toHaveBeenCalled();
  });
});
