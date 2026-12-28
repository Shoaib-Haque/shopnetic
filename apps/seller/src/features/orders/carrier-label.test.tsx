import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SellerBoxLabel, SellerOrderBox, SellerOrderDetail } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import common from '../../../messages/en/common.json';
import { OrdersApiError } from './api';
import { CarrierLabelPanel, parseLabelCm, parseLabelKg } from './carrier-label';
import { orderErrorKey } from './error-copy';
import { OrderButtons } from './order-buttons';
import { LABEL_POLL_MS } from './boxes';
import { OrderDetailView } from './order-detail-view';
import type { OrderActions } from './use-order-actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const fetchMock = vi.fn<typeof fetch>();
const AT = '2026-12-17T08:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

const bought: SellerBoxLabel = {
  id: uuid(7),
  status: 'bought',
  carrier: 'USPS',
  service: 'Ground Advantage',
  estDays: 3,
  trackingNo: '9400100000000000000001',
  failureCode: null,
  hasFile: true,
};

function box(n: number, over: Partial<SellerOrderBox> = {}): SellerOrderBox {
  return {
    id: uuid(n),
    boxNo: n,
    status: 'waiting',
    items: [{ lineId: uuid(8), title: 'Cotton Tee', qty: 1 }],
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    packBy: AT,
    late: false,
    cancelledBy: null,
    cancelReason: null,
    refund: null,
    canCancel: false,
    canSplit: false,
    warehouseName: 'Austin',
    parcelCode: null,
    way: 'carrier',
    trackingNo: null,
    trackingUrl: null,
    trackingEvents: [],
    label: null,
    labelSize: { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: null },
    labelCharges: true,
    ...over,
  };
}

function order(over: Partial<SellerOrderDetail> = {}): SellerOrderDetail {
  return {
    id: uuid(5),
    paymentCheck: false,
    orderNumber: 'SN-261217-AAAA01',
    status: 'confirmed',
    placedAt: AT,
    shipBy: AT,
    late: false,
    buyerName: 'Jane Buyer',
    buyerCity: 'Austin',
    itemCount: 1,
    firstItemTitle: 'Cotton Tee',
    lineCount: 1,
    itemsSubtotalMinor: 1999,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    platformShippingDiscountMinor: 0,
    sellerShippingDiscountMinor: 0,
    commissionMinor: 200,
    parcelCode: null,
    boxes: [box(1)],
    paymentFailed: false,
    cancelReason: null,
    returnReason: null,
    updatedAt: AT,
    paymentMethodType: 'card',
    cancelledBy: null,
    cancelNote: null,
    lines: [],
    events: [],
    spendTiers: [],
    deals: [],
    documents: [],
    documentStatus: 'none',
    ...over,
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (code: string, status: number): Response => json({ error: { code } }, status);
const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const openForm = async (initial = order()): Promise<HTMLElement> => {
  renderSeller(<OrderDetailView initialOrder={initial} locale="en" />);
  fireEvent.click(screen.getByRole('button', { name: 'Get label' }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('form rules (plan/50 SH-T41)', () => {
  it('reads kg and cm within the carrier limits', () => {
    expect([parseLabelKg('0.001'), parseLabelKg('68'), parseLabelKg('68.001')]).toEqual([
      1,
      68_000,
      null,
    ]);
    expect([parseLabelKg('0'), parseLabelKg('1,5'), parseLabelKg('1.2345')]).toEqual([
      null,
      null,
      null,
    ]);
    expect([parseLabelCm('1'), parseLabelCm('274'), parseLabelCm('30.5')]).toEqual([10, 2740, 305]);
    expect([parseLabelCm('0.9'), parseLabelCm('274.1'), parseLabelCm('3.25')]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('every error code of SH4a has its own text', () => {
    const codes = [
      'LABEL_NEEDED',
      'LABEL_PENDING',
      'CARRIER_NOT_AVAILABLE',
      'LABEL_ADDRESS_INVALID',
      'LABEL_SENDER_INVALID',
      'LABEL_NO_RATE',
      'LABEL_TOO_EXPENSIVE',
      'LABEL_PROVIDER_DOWN',
      'LABEL_ALREADY_SCANNED',
    ];
    const keys = codes.map((c) => orderErrorKey(new OrdersApiError(c, 409)));
    expect(new Set(keys).size).toBe(codes.length);
    const texts: Record<string, string> = common.orders.errors;
    for (const key of keys) expect(texts[key], key).toBeTruthy();
    expect(keys).not.toContain('generic');
  });

  it('every failure reason has its own text', () => {
    const failures = common.orders.labels.failure;
    expect(Object.keys(failures)).toEqual(
      expect.arrayContaining([
        'too_expensive',
        'payment_declined',
        'authorization_expired',
        'purchase_refused',
        'carrier_account',
        'not_bought',
        'rate_gone',
        'cancelled',
        'duplicate',
      ]),
    );
  });
});

describe('Get label on the order page', () => {
  it('a carrier box has "Get label" instead of "Mark as packed"', () => {
    renderSeller(<OrderDetailView initialOrder={order()} locale="en" />);
    expect(screen.queryByRole('button', { name: 'Mark as packed' })).toBeNull();
    expect(screen.getByText('Goes by carrier')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get label' })).toBeInTheDocument();
  });

  it('starts from the hint, shows lb and in, says the card is charged, sends g and mm once', async () => {
    let finish: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const dialog = await openForm();
    expect(screen.getByLabelText('Weight')).toHaveValue('0.9');
    expect(screen.getByLabelText('Length')).toHaveValue('30');
    expect(screen.getByLabelText('Height')).toHaveValue('');
    expect(within(dialog).getByText('About 2 lb')).toBeInTheDocument();
    expect(within(dialog).getByText('About 11.8 in')).toBeInTheDocument();
    expect(
      within(dialog).getByText("The buyer's card is charged now, when the label is bought."),
    ).toBeInTheDocument();

    const submit = within(dialog).getByRole('button', { name: 'Get label' });
    fireEvent.click(submit);
    expect(within(dialog).getByText('Enter a value.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    type('Height', '10.5');
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`/api/seller/orders/${uuid(5)}/boxes/${uuid(1)}/label`);
    expect(JSON.parse(String(init?.body))).toEqual({
      weightG: 900,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 105,
      expectedUpdatedAt: AT,
    });
    // A slow answer keeps the dialog busy and open.
    expect(submit).toBeDisabled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    finish(
      json({
        data: order({
          status: 'packed',
          boxes: [box(1, { status: 'packed', label: bought, trackingNo: bought.trackingNo })],
        }),
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('USPS Ground Advantage, about 3 days')).toBeInTheDocument();
    expect(screen.getByText(`Tracking number: ${bought.trackingNo}`)).toBeInTheDocument();
  });

  it('no card line when nothing is charged', async () => {
    const dialog = await openForm(order({ boxes: [box(1, { labelCharges: false })] }));
    expect(within(dialog).queryByText(/card is charged/)).toBeNull();
  });

  it.each([
    ['0', 'Enter 0.001 to 68 kg.'],
    ['68.001', 'Enter 0.001 to 68 kg.'],
  ])('weight %s is refused', async (value, message) => {
    const dialog = await openForm();
    type('Weight', value);
    type('Height', '10');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get label' }));
    expect(within(dialog).getByText(message)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([['0.9'], ['274.1'], ['3.25']])('side %s cm is refused', async (value) => {
    const dialog = await openForm();
    type('Height', value);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get label' }));
    expect(
      within(dialog).getByText('Enter 1 to 274 cm, with at most one decimal.'),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['no rate', fail('LABEL_NO_RATE', 422), 'No carrier can take this box'],
    ['warehouse', fail('LABEL_SENDER_INVALID', 422), 'needs a full US address'],
    ['carrier down', fail('LABEL_PROVIDER_DOWN', 503), 'does not answer'],
    ['server error', fail('INTERNAL', 500), 'Something went wrong'],
    ['malformed answer', json({ data: { nope: true } }), 'Something went wrong'],
  ])('keeps what was typed after a failure: %s', async (_name, response, text) => {
    fetchMock.mockResolvedValueOnce(response);
    const dialog = await openForm();
    type('Height', '12');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get label' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByLabelText('Height')).toHaveValue('12');
    expect(screen.getByLabelText('Weight')).toHaveValue('0.9');
  });

  it('offline: no request, the dialog says so', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const dialog = await openForm();
    type('Height', '12');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get label' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/offline/);
    expect(screen.getByLabelText('Height')).toHaveValue('12');
  });

  it('asks again by itself while the bank has not answered', async () => {
    vi.useFakeTimers();
    const waiting = order({ boxes: [box(1, { label: { ...bought, status: 'pending' } })] });
    fetchMock.mockResolvedValueOnce(
      json({
        data: order({ status: 'packed', boxes: [box(1, { status: 'packed', label: bought })] }),
      }),
    );
    renderSeller(<OrderDetailView initialOrder={waiting} locale="en" />);
    expect(screen.getByText(/Waiting for the buyer's bank/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Get label' })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LABEL_POLL_MS);
    });
    expect(fetchMock).toHaveBeenCalledWith(`/api/seller/orders/${uuid(5)}`, undefined);
    vi.useRealTimers();
    expect(await screen.findByText('USPS Ground Advantage, about 3 days')).toBeInTheDocument();
  });

  it('a failed label names the reason and offers Try again', () => {
    const failed = {
      ...bought,
      status: 'failed' as const,
      failureCode: 'payment_declined' as const,
    };
    renderSeller(
      <OrderDetailView initialOrder={order({ boxes: [box(1, { label: failed })] })} locale="en" />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent("The buyer's card was declined");
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('a bought label', () => {
  const packed = () =>
    order({ status: 'packed', boxes: [box(1, { status: 'packed', label: bought })] });

  it('opens the file through a short link', async () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    vi.stubGlobal(
      'open',
      vi.fn(() => tab),
    );
    fetchMock.mockResolvedValueOnce(
      json({ data: { url: 'https://files.test/label.pdf', expiresAt: AT } }),
    );
    renderSeller(<OrderDetailView initialOrder={packed()} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open label' }));
    await waitFor(() => expect(tab.location.href).toBe('https://files.test/label.pdf'));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/api/seller/orders/${uuid(5)}/boxes/${uuid(1)}/label/file`,
    );
  });

  it('two clicks in the same frame still send one request (the button is not disabled yet)', async () => {
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => undefined));
    const dialog = await openForm();
    type('Height', '10');
    const submit = within(dialog).getByRole('button', { name: 'Get label' });
    act(() => {
      submit.click();
      submit.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('voids only after the confirm, and the box waits again', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: order({ boxes: [box(1, { label: { ...bought, status: 'void_pending' } })] }) }),
    );
    renderSeller(<OrderDetailView initialOrder={packed()} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Void label' }));
    const dialog = await screen.findByRole('dialog');
    expect(fetchMock).not.toHaveBeenCalled();
    const confirm = within(dialog).getByRole('button', { name: 'Void label' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`/api/seller/orders/${uuid(5)}/boxes/${uuid(1)}/label/void`);
    expect(JSON.parse(String(init?.body))).toEqual({ expectedUpdatedAt: AT });
    expect(
      screen.getByText('Void sent to the carrier. Do not use this label.'),
    ).toBeInTheDocument();
  });

  it('has no own-staff print label', () => {
    renderSeller(<OrderDetailView initialOrder={packed()} locale="en" />);
    expect(screen.queryByRole('link', { name: /Print label/ })).toBeNull();
  });
});

describe('boxes with different ways', () => {
  const own = (n: number): SellerOrderBox =>
    box(n, { way: 'own_staff', labelSize: null, labelCharges: false, warehouseName: 'Reno' });

  it('"Mark all as packed" leaves carrier boxes out and says so', () => {
    renderSeller(
      <OrderDetailView initialOrder={order({ boxes: [box(1), own(2), own(3)] })} locale="en" />,
    );
    expect(screen.queryByRole('button', { name: 'Mark all boxes as packed' })).toBeNull();
    expect(
      screen.getByText(
        'Boxes that go by carrier are packed by getting their label, one by one below.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark box 2 as packed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get label for box 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark box 1 as packed' })).toBeNull();
  });

  it('on the list, a carrier order links to its page for the label', () => {
    const actions: OrderActions = {
      busyId: null,
      cancelling: null,
      askCancel: vi.fn(),
      packed: null,
      closePacked: vi.fn(),
      receiving: null,
      askReceived: vi.fn(),
      receive: vi.fn(),
      splitting: null,
      askSplit: vi.fn(),
      split: vi.fn(),
      labelling: null,
      askLabel: vi.fn(),
      labelError: null,
      getLabel: vi.fn(),
      voiding: null,
      askVoid: vi.fn(),
      voidLabel: vi.fn(),
      confirm: vi.fn(),
      pack: vi.fn(),
      cancel: vi.fn(),
    };
    renderSeller(<OrderButtons order={order()} actions={actions} />);
    expect(screen.getByRole('link', { name: 'Get label' })).toHaveAttribute(
      'href',
      `/en/orders/${uuid(5)}`,
    );
    expect(screen.queryByRole('button', { name: 'Mark as packed' })).toBeNull();
  });

  it('shows No news yet when bought without scans, then shows carrier link and scans newest first', () => {
    const actions: OrderActions = {
      busyId: null,
      cancelling: null,
      askCancel: vi.fn(),
      packed: null,
      closePacked: vi.fn(),
      receiving: null,
      askReceived: vi.fn(),
      receive: vi.fn(),
      splitting: null,
      askSplit: vi.fn(),
      split: vi.fn(),
      labelling: null,
      askLabel: vi.fn(),
      labelError: null,
      getLabel: vi.fn(),
      voiding: null,
      askVoid: vi.fn(),
      voidLabel: vi.fn(),
      confirm: vi.fn(),
      pack: vi.fn(),
      cancel: vi.fn(),
    };
    const { rerender } = renderSeller(
      <CarrierLabelPanel
        order={order()}
        box={box(1, {
          status: 'packed',
          label: bought,
          trackingNo: bought.trackingNo,
          trackingUrl: 'https://track.example.com/1',
          trackingEvents: [],
        })}
        actions={actions}
      />,
    );
    expect(screen.getByText('No news yet')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Track on carrier site' });
    expect(link).toHaveAttribute('href', 'https://track.example.com/1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    rerender(
      <CarrierLabelPanel
        order={order()}
        box={box(1, {
          status: 'picked_up',
          label: bought,
          trackingNo: bought.trackingNo,
          trackingUrl: 'https://track.example.com/1',
          trackingEvents: [
            {
              status: 'TRANSIT',
              substatus: null,
              time: '2026-12-18T12:00:00.000Z',
              city: 'Dallas',
              state: 'TX',
              country: 'US',
            },
            {
              status: 'PRE_TRANSIT',
              substatus: null,
              time: '2026-12-18T08:00:00.000Z',
              city: null,
              state: null,
              country: null,
            },
          ],
        })}
        actions={actions}
      />,
    );
    expect(screen.getByText('In transit')).toBeInTheDocument();
    expect(
      screen.getByTestId('carrier-tracking').querySelector('p.font-medium')?.textContent,
    ).toMatch(/Last news: \w{3} \d{1,2}, .*\d:\d\d/);
    const items = screen.getByRole('list', { name: 'Tracking history' }).querySelectorAll('li');
    expect(items.length).toBe(2);
    expect(items[0]?.textContent).toContain('Dallas, TX, US');
    expect(items[1]?.textContent).not.toContain(' · ');
  });
});
