import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { adminReturnViewSchema, returnCarrierLabelSchema } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminReturnsView } from './admin-returns-view';

vi.mock('@/features/admin-api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/admin-api/client')>()),
  adminApi: vi.fn(),
}));

import { adminApi, AdminApiError } from '@/features/admin-api/client';
const api = vi.mocked(adminApi);

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-10T10:00:00.000Z';
const NO = 'RT-261221-AAAAAA';

const label = (over: object = {}) =>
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
const detail = (over: object = {}) =>
  adminReturnViewSchema.parse({
    id: uuid(1),
    returnNumber: NO,
    orderId: uuid(2),
    subOrderId: uuid(3),
    buyerAccountId: uuid(4),
    sellerId: uuid(5),
    status: 'approved',
    resolution: 'refund',
    reasonKind: 'changed_mind',
    pickupFeeMinor: 499,
    pickupFeePayer: 'buyer',
    sellerDeadlineAt: null,
    escalationDeadlineAt: null,
    disputeId: null,
    refundId: null,
    walletEntryId: null,
    replacementSubOrderId: null,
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
    lines: [],
    events: [],
    actions: { cancel: true, forceAccept: false, reassign: false, ownStaff: true },
    ...over,
  });

let current: unknown;
let post: () => Promise<unknown>;
const posts = () => api.mock.calls.filter(([, o]) => o?.method === 'POST');

async function show(data: unknown, canManage = true) {
  current = data;
  renderAdmin(<AdminReturnsView locale="en" canManage={canManage} openReturn={NO} />);
  await screen.findByTestId('admin-return-summary');
}

const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = scrolled;
  api.mockReset();
  api.mockImplementation(async (path, options) => {
    if (options?.method === 'POST') return post();
    return path.includes('?') || path === '/returns'
      ? { data: [], meta: { nextCursor: null } }
      : current;
  });
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
});
afterEach(cleanup);

describe('admin return by carrier (plan/50 SH6b)', () => {
  it('opens the return of the URL with its labels, scans and no driver', async () => {
    const scans = [
      { status: 'TRANSIT', substatus: null, time: AT, city: 'Austin', state: 'TX', country: 'US' },
    ];
    await show(
      detail({
        carrierLabels: [
          label({ trackingEvents: scans }),
          label({
            id: uuid(10),
            kind: 'send_back',
            status: 'failed',
            failureCode: 'no_rate',
            trackingNo: null,
          }),
        ],
      }),
    );
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('admin-return-way').textContent).toBe('by carrier, no driver');
    expect(screen.queryByTestId('admin-return-trip')).toBeNull();
    const labels = screen.getByTestId('admin-return-labels');
    expect(labels.textContent).toContain('Tracking 9400111');
    expect(labels.textContent).toContain('Return label (buyer to seller) · bought');
    expect(labels.textContent).toContain('Austin, TX, US');
    expect(labels.textContent).toContain('Send-back label (seller to buyer) · failed');
    expect(labels.textContent).toContain('No carrier offers a rate for this box.');
    expect(screen.queryByRole('button', { name: 'Reassign trip' })).toBeNull();
  });

  it('switches to own staff with a note, once', async () => {
    await show(detail());
    post = async () =>
      detail({ way: 'own_staff', actions: { cancel: true, forceAccept: false, reassign: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to own staff' }));
    const confirm = screen.getByRole('button', { name: 'Switch to own staff' });
    fireEvent.click(confirm);
    expect(screen.getByText('Write 3 to 500 characters.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: 'no carrier here' } });
    act(() => {
      confirm.click();
      confirm.click();
    });
    expect(await screen.findByTestId('admin-return-trip')).toBeTruthy();
    expect(posts()).toEqual([
      [
        `/returns/${NO}/own-staff`,
        { method: 'POST', body: { expectedUpdatedAt: AT, note: 'no carrier here' } },
      ],
    ]);
    expect(screen.queryByRole('button', { name: 'Switch to own staff' })).toBeNull();
  });

  it.each([
    ['LABEL_PENDING', /A label is being bought right now/],
    ['LABEL_ALREADY_SCANNED', /The carrier already has the items/],
    ['CONFLICT', /The return changed meanwhile/],
  ])('%s keeps the note and says why', async (code, text) => {
    await show(detail());
    post = async () => Promise.reject(new AdminApiError(code, 409));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to own staff' }));
    const note = screen.getByLabelText<HTMLTextAreaElement>(/Note/);
    fireEvent.change(note, { target: { value: 'no carrier here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to own staff' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(text));
    expect(note.value).toBe('no carrier here');
  });

  it('says who pays when the carrier lost the items', async () => {
    await show(
      detail({
        status: 'in_transit',
        actions: { cancel: false, forceAccept: true, reassign: false, ownStaff: false },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Accept as lost' }));
    expect(screen.getByText(/Shopnetic pays the seller back/)).toBeTruthy();
  });

  it('without return:manage there are no actions', async () => {
    await show(detail(), false);
    expect(screen.queryByTestId('return-actions')).toBeNull();
    expect(screen.getByTestId('admin-return-labels')).toBeTruthy();
  });
});
