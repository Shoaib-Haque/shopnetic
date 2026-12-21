import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster } from '@shopnetic/ui';
import {
  returnCarrierLabelSchema,
  sellerReturnViewSchema,
  type ReturnCarrierLabel,
  type SellerReturnView,
} from '@shopnetic/contracts';
import commonMessages from '../../../messages/en/common.json';
import { LABEL_POLL_MS } from '../orders/boxes';
import { SellerReturnsView } from './seller-returns-view';

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-10T10:00:00.000Z';
const NO = 'RT-261221-AAAAAA';
const PATH = `/api/seller/returns/${NO}`;

const label = (over: Partial<ReturnCarrierLabel> = {}): ReturnCarrierLabel =>
  returnCarrierLabelSchema.parse({
    id: uuid(9),
    kind: 'send_back',
    status: 'bought',
    carrier: 'USPS',
    service: 'Ground Advantage',
    trackingNo: '9400222',
    trackingUrl: 'https://track.example.com/9400222',
    hasFile: true,
    boughtAt: AT,
    lastDay: null,
    ...over,
  });
const view = (over: Record<string, unknown> = {}): SellerReturnView =>
  sellerReturnViewSchema.parse({
    id: uuid(1),
    returnNumber: NO,
    orderId: uuid(2),
    subOrderId: uuid(3),
    status: 'sending_back',
    resolution: 'refund',
    reasonKind: 'changed_mind',
    pickupFeeMinor: 499,
    pickupFeePayer: 'buyer',
    sellerDeadlineAt: null,
    escalationDeadlineAt: null,
    approvedAt: AT,
    pickedUpAt: AT,
    receivedAt: AT,
    decidedAt: AT,
    closedAt: null,
    cancelledAt: null,
    createdAt: AT,
    updatedAt: AT,
    way: 'carrier',
    carrierLabels: [],
    sendBackLabelNeeded: true,
    lines: [],
    events: [],
    ...over,
  });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refuse =
  (code: string, status = 409) =>
  async () =>
    json({ error: { code } }, status);

const fetchMock = vi.fn<typeof fetch>();
let current: SellerReturnView;
let post: () => Promise<Response>;
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');

async function show(data: SellerReturnView) {
  current = data;
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
      <SellerReturnsView locale="en" openReturn={NO} />
      <Toaster />
    </NextIntlClientProvider>,
  );
  await screen.findByText(`Return ${NO}`);
}
async function fillAndSend() {
  fireEvent.click(screen.getByRole('button', { name: /^(Get label|Try again)$/ }));
  for (const [name, value] of [
    ['Weight', '1.2'],
    ['Length', '30'],
    ['Width', '20'],
    ['Height', '10'],
  ] as const) {
    fireEvent.change(await screen.findByLabelText(name), { target: { value } });
  }
  const dialog = screen.getByRole('dialog');
  const send = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Get label')!;
  // Both in one frame: the button is not disabled yet.
  act(() => {
    send.click();
    send.click();
  });
}

const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = scrolled;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input, init) => {
    if (init?.method === 'POST') return post();
    if (String(input).includes('?tab=')) return json({ data: [], meta: { nextCursor: null } });
    if (String(input).endsWith('/file')) {
      return json({ data: { url: 'https://files.test/back.pdf', expiresAt: AT } });
    }
    return json({ data: current });
  });
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('seller return by carrier (plan/50 SH6b)', () => {
  it('shows where the box of the buyer is; a return with a driver shows nothing', async () => {
    const incoming = label({
      kind: 'return',
      trackingNo: '9400111',
      lastDay: '2026-12-24T10:00:00.000Z',
    });
    await show(view({ status: 'approved', sendBackLabelNeeded: false, carrierLabels: [incoming] }));
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/drop the box off, until Dec 24, 2026/)).toBeTruthy();
    expect(screen.getByText('Tracking number: 9400111')).toBeTruthy();
    expect(screen.queryByTestId('send-back-panel')).toBeNull();
    cleanup();
    await show(view({ way: 'own_staff', sendBackLabelNeeded: false }));
    expect(screen.queryByText('The buyer sends it back by carrier')).toBeNull();
    expect(screen.queryByTestId('send-back-panel')).toBeNull();
  });

  it('buys the label once with the size and the version, then opens the file', async () => {
    await show(view());
    post = async () =>
      json({ data: view({ sendBackLabelNeeded: false, carrierLabels: [label()], updatedAt: AT }) });
    await fillAndSend();
    expect(await screen.findByText('Tracking number: 9400222')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]![0]).toBe(`${PATH}/send-back-label`);
    expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({
      weightG: 1200,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 100,
      expectedUpdatedAt: AT,
    });
    expect(screen.queryByRole('button', { name: 'Get label' })).toBeNull();
    const tab = { location: { href: '' }, close: vi.fn() };
    vi.stubGlobal(
      'open',
      vi.fn(() => tab),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open label' }));
    await waitFor(() => expect(tab.location.href).toBe('https://files.test/back.pdf'));
  });

  it('a refusal keeps the typed values and says why', async () => {
    await show(view());
    post = refuse('LABEL_NO_RATE');
    await fillAndSend();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'No carrier can take this box',
    );
    const weight = screen.getByLabelText<HTMLInputElement>('Weight');
    expect(weight.value).toBe('1.2');
    post = async () => Promise.reject(new TypeError('offline'));
    fireEvent.click(
      [...screen.getByRole('dialog').querySelectorAll('button')].find(
        (b) => b.textContent === 'Get label',
      )!,
    );
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('offline'));
    expect(weight.value).toBe('1.2');
  });

  it('a return that moved on closes the form and shows its latest state', async () => {
    await show(view());
    post = refuse('CONFLICT');
    current = view({ way: 'own_staff', sendBackLabelNeeded: false });
    await fillAndSend();
    await waitFor(() => expect(screen.queryByTestId('send-back-panel')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText(/This return was changed in the meantime/)).toBeTruthy();
  });

  it('asks again by itself while the label is being bought', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(
      view({
        sendBackLabelNeeded: false,
        carrierLabels: [label({ status: 'buying', trackingNo: null, hasFile: false })],
      }),
    );
    expect(screen.getByText(/Buying the label from the carrier/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get label' })).toBeNull();
    current = view({ sendBackLabelNeeded: false, carrierLabels: [label()] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LABEL_POLL_MS);
    });
    expect(screen.getByRole('button', { name: 'Open label' })).toBeTruthy();
    const calls = fetchMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * LABEL_POLL_MS);
    });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('a failed label says why and can be tried again', async () => {
    await show(
      view({
        carrierLabels: [
          label({
            status: 'failed',
            failureCode: 'purchase_refused',
            trackingNo: null,
            hasFile: false,
          }),
        ],
      }),
    );
    expect(screen.getByRole('alert').textContent).toContain('The carrier refused this label');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('voids until the first scan; after it there is nothing to open or void', async () => {
    await show(view({ sendBackLabelNeeded: false, carrierLabels: [label()] }));
    post = async () => json({ data: view({ carrierLabels: [label({ status: 'void_pending' })] }) });
    fireEvent.click(screen.getByRole('button', { name: 'Void label' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('The rejected items need a new label');
    fireEvent.click(
      [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Void label')!,
    );
    expect(await screen.findByText(/The label was voided. Do not use it/)).toBeTruthy();
    expect(posts()[0]![0]).toBe(`${PATH}/send-back-label/void`);
    expect(screen.getByRole('button', { name: 'Get label' })).toBeTruthy();
    cleanup();
    await show(
      view({ sendBackLabelNeeded: false, sendBackPickedUpAt: AT, carrierLabels: [label()] }),
    );
    expect(screen.queryByRole('button', { name: 'Void label' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open label' })).toBeNull();
    expect(screen.getByText('Tracking number: 9400222')).toBeTruthy();
  });
});
