import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import {
  buyerReturnViewSchema,
  returnCarrierLabelSchema,
  type BuyerReturnView,
  type ReturnCarrierLabel,
} from '@shopnetic/contracts';
import ordersMessages from '../../../messages/en/orders.json';
import { ReturnDetailView } from './return-detail-view';

const { mockSocket, ticket } = vi.hoisted(() => ({
  mockSocket: {
    handlers: new Map<string, (data?: unknown) => void>(),
    emit: vi.fn(),
    disconnect: vi.fn(),
    on(event: string, fn: (data?: unknown) => void) {
      this.handlers.set(event, fn);
    },
  },
  ticket: vi.fn(async () => ({
    ticket: 't',
    expiresIn: 60,
    renewWithin: 300,
    realtimeUrl: 'http://localhost:4001',
  })),
}));
vi.mock('socket.io-client', () => ({ io: vi.fn(() => mockSocket) }));
vi.mock('@shopnetic/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shopnetic/http-client')>()),
  fetchRealtimeTicket: ticket,
  keepTicketFresh: vi.fn(() => () => {}),
}));

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-10T10:00:00.000Z';
const NO = 'RT-261221-AAAAAA';

const label = (over: Partial<ReturnCarrierLabel> = {}): ReturnCarrierLabel =>
  returnCarrierLabelSchema.parse({
    id: uuid(9),
    kind: 'return',
    status: 'bought',
    carrier: 'USPS',
    service: 'Ground Advantage',
    trackingNo: '9400111',
    trackingUrl: 'https://track.example.com/9400111',
    hasFile: true,
    boughtAt: AT,
    lastDay: '2026-12-24T10:00:00.000Z',
    ...over,
  });
const view = (over: Record<string, unknown> = {}): BuyerReturnView =>
  buyerReturnViewSchema.parse({
    id: uuid(1),
    returnNumber: NO,
    orderId: uuid(2),
    subOrderId: uuid(3),
    status: 'approved',
    resolution: 'refund',
    reasonKind: 'changed_mind',
    pickupFeeMinor: 499,
    pickupFeePayer: 'buyer',
    sellerDeadlineAt: null,
    escalationDeadlineAt: null,
    approvedAt: AT,
    pickedUpAt: null,
    receivedAt: null,
    decidedAt: null,
    closedAt: null,
    cancelledAt: null,
    createdAt: AT,
    updatedAt: AT,
    way: 'carrier',
    carrierLabels: [label()],
    returnCode: null,
    lines: [],
    events: [],
    ...over,
  });
const event = (n: number, type: string, payload: object = {}) => ({
  id: uuid(100 + n),
  type,
  payload,
  actorType: 'system',
  createdAt: AT,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn<typeof fetch>();
let current: BuyerReturnView;
let fileAnswer: () => Promise<Response>;
const reads = () => fetchMock.mock.calls.filter(([u]) => String(u) === `/api/returns/${NO}`).length;
const fileCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/label/file'));

async function show(data: BuyerReturnView) {
  current = data;
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <ReturnDetailView locale="en" returnNumber={NO} />
    </NextIntlClientProvider>,
  );
  await screen.findByText(`Return ${NO}`);
}

const tab = { location: { href: '' }, close: vi.fn() };
beforeEach(() => {
  mockSocket.handlers.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) =>
    String(input).endsWith('/label/file') ? fileAnswer() : json({ data: current }),
  );
  fileAnswer = async () => json({ data: { url: 'https://files.test/label.pdf', expiresAt: AT } });
  vi.stubGlobal('fetch', fetchMock);
  tab.location.href = '';
  tab.close.mockReset();
  vi.stubGlobal(
    'open',
    vi.fn(() => tab),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a return by carrier (plan/50 SH6b)', () => {
  it('shows the label with the last day, its tracking, and no code or driver', async () => {
    await show(view());
    expect(screen.getByText('Approved — drop the box off with the carrier')).toBeTruthy();
    expect(screen.getByText(/drop the box off with USPS\./)).toBeTruthy();
    expect(screen.getByText(/Drop it off by December 24, 2026\./)).toBeTruthy();
    expect(screen.getByText('Return by carrier · tracking number 9400111')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Track on carrier site/ }).getAttribute('href')).toBe(
      'https://track.example.com/9400111',
    );
    expect(screen.queryByTestId('return-code')).toBeNull();
  });

  it('opens the file once on a double click, in the tab opened by the click', async () => {
    await show(view());
    const open = screen.getByRole('button', { name: 'Open label' });
    // Both in one frame: the button is not disabled yet.
    act(() => {
      open.click();
      open.click();
    });
    await waitFor(() => expect(tab.location.href).toBe('https://files.test/label.pdf'));
    expect(fileCalls()).toHaveLength(1);
  });

  it('says why the file does not open: saving, offline, server error', async () => {
    await show(view());
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open label' }));
    fileAnswer = async () => json({ error: { code: 'LABEL_PENDING' } }, 409);
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('still being saved');
    fileAnswer = async () => Promise.reject(new TypeError('offline'));
    open();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('offline'));
    fileAnswer = async () => json({ error: { code: 'INTERNAL' } }, 500);
    open();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Could not open the label'),
    );
    expect(tab.close).toHaveBeenCalledTimes(3);
  });

  it('a label that is no longer usable reads the return again', async () => {
    await show(view());
    fileAnswer = async () => json({ error: { code: 'LABEL_NOT_FOUND' } }, 404);
    current = view({
      status: 'cancelled',
      events: [event(1, 'return.cancelled', { reason: 'not_sent' })],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open label' }));
    expect(await screen.findByText('Cancelled: the box was not dropped off in time')).toBeTruthy();
    expect(screen.queryByTestId('return-label')).toBeNull();
    expect(screen.queryByTestId('return-tracking')).toBeNull();
  });

  it.each([
    ['no label yet', []],
    ['a failed label', [label({ status: 'failed', trackingNo: null, hasFile: false })]],
    ['a file still being saved', [label({ hasFile: false })]],
  ])('%s: being prepared, nothing to open', async (_name, carrierLabels) => {
    await show(view({ carrierLabels }));
    expect(screen.getByText(/We are preparing your return label/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open label' })).toBeNull();
  });

  it('reads itself again on a live event for this return only, without a skeleton', async () => {
    await show(view());
    await waitFor(() => expect(mockSocket.handlers.has('return.updated')).toBe(true));
    vi.useFakeTimers();
    current = view({
      status: 'in_transit',
      carrierLabels: [
        label({
          trackingEvents: [
            {
              status: 'TRANSIT',
              substatus: null,
              time: AT,
              city: 'Austin',
              state: 'TX',
              country: 'US',
            },
          ],
        }),
      ],
      events: [
        event(1, 'return.label_ready', { kind: 'return' }),
        event(2, 'return.picked_up', { byCarrier: true }),
      ],
    });
    const push = mockSocket.handlers.get('return.updated')!;
    push({ returnNumber: 'RT-OTHER' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(reads()).toBe(1);
    push({ returnNumber: NO });
    push({ returnNumber: NO });
    expect(reads()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(reads()).toBe(2);
    expect(screen.getByText('In transit to seller')).toBeTruthy();
    expect(screen.getByText('Handed to the carrier')).toBeTruthy();
    expect(screen.getByText(/Austin, TX, US/)).toBeTruthy();
    expect(screen.queryByTestId('return-label')).toBeNull();

    // A failed quiet read keeps the page as it is.
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    push({ returnNumber: NO });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(reads()).toBe(3);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('In transit to seller')).toBeTruthy();
  });

  it('rejected items: first a wait without a code, then the tracking of the way back', async () => {
    await show(view({ status: 'sending_back' }));
    expect(screen.getByTestId('send-back-waiting').textContent).toContain('by carrier');
    expect(screen.queryByText(/Your code appears here/)).toBeNull();
    cleanup();
    await show(
      view({
        status: 'sending_back',
        carrierLabels: [
          label(),
          label({ id: uuid(10), kind: 'send_back', trackingNo: '9400222', lastDay: null }),
        ],
        events: [event(1, 'return.label_ready', { kind: 'send_back' })],
      }),
    );
    expect(screen.queryByTestId('send-back-waiting')).toBeNull();
    expect(
      screen.getByText('Coming back to you by carrier · tracking number 9400222'),
    ).toBeTruthy();
    expect(screen.getByText('The seller has the label to send the items back')).toBeTruthy();
  });

  it('a return moved to our own staff shows the code and no label', async () => {
    await show(view({ way: 'own_staff', carrierLabels: [], returnCode: '123456' }));
    expect(screen.getByText('123456')).toBeTruthy();
    expect(screen.queryByTestId('return-label')).toBeNull();
  });
});
