import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminParcel } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AllParcelsView } from './all-parcels-view';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const anna = { id: id(7), email: 'anna@shopnetic.test' };
const ben = { id: id(8), email: 'ben@shopnetic.test' };

function parcel(n: number, o: Partial<AdminParcel> = {}): AdminParcel {
  return {
    boxNo: 1,
    boxCount: 1,
    id: id(n),
    orderId: id(9),
    orderNumber: `SN-${n}`,
    status: 'picked_up',
    shopName: 'Shopnetic Retail',
    toCity: 'San Francisco',
    toState: 'CA',
    paymentMethodType: 'card',
    payment: 'ok',
    packedAt: '2026-11-25T08:00:00.000Z',
    pickedUpAt: '2026-11-25T09:00:00.000Z',
    deliveredAt: null,
    authExpiresAt: null,
    assignedTo: anna,
    attempts: [],
    receivedBy: null,
    withoutCodeReason: null,
    flaggedAt: null,
    flagCheckedAt: null,
    refund: null,
    ...o,
  };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const list = (data: AdminParcel[]) =>
  json({
    data,
    meta: {
      nextCursor: null,
      counts: { active: data.length, attention: 1, waiting_pickup: 0, overdue: 0 },
    },
  });
const fail = (code: string, status: number) => json({ error: { code, status } }, status);

const fetchMock = vi.fn<typeof fetch>();
const lastBody = (): unknown => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  // Radix Select in jsdom.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(first: Response) {
  fetchMock.mockResolvedValueOnce(first);
  renderAdmin(<AllParcelsView locale="en" ordersPath="/en/x/orders" />);
}
async function choose(option: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Reassign parcel SN-1' }));
  const dialog = within(await screen.findByRole('dialog'));
  const trigger = await dialog.findByRole('combobox');
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
  return dialog;
}

describe('AllParcelsView', () => {
  it('shows who has it, attempts with notes, and the delivery without code', async () => {
    show(
      list([
        parcel(1, {
          attempts: [
            {
              attemptNo: 1,
              reason: 'other',
              note: 'dog',
              staffEmail: anna.email,
              createdAt: '2026-11-25T10:00:00.000Z',
            },
          ],
        }),
        parcel(2, {
          status: 'delivered',
          receivedBy: 'Jane',
          withoutCodeReason: 'Phone off',
        }),
      ]),
    );
    expect(await screen.findByText(/Attempt 1: Other reason: dog/)).toBeTruthy();
    expect(screen.getByText(/With anna@shopnetic.test/)).toBeTruthy();
    expect(screen.getByText(/Delivery staff: anna@shopnetic.test/)).toBeTruthy();
    expect(screen.getByText('No code: Phone off')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reassign parcel SN-2' })).toBeNull();
  });

  it('the cash badge is left off a cash parcel the wallet paid in full (plan/47 RT4)', async () => {
    show(
      list([
        parcel(1, { paymentMethodType: 'cod' }),
        parcel(2, { paymentMethodType: 'cod', walletPaidAll: true }),
      ]),
    );
    await screen.findByText('SN-2');
    expect(screen.getAllByText('Cash on delivery')).toHaveLength(1);
  });

  it('gives it to someone else; after pickup not to nobody', async () => {
    show(list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(json({ data: [anna, ben] }));
    const dialog = await choose(ben.email);
    expect(screen.queryByRole('option', { name: /Nobody/ })).toBeNull();
    fetchMock.mockResolvedValueOnce(json({ data: parcel(1, { assignedTo: ben }) }));
    fireEvent.click(dialog.getByRole('button', { name: 'Reassign' }));
    expect(await screen.findByText(/With ben@shopnetic.test/)).toBeTruthy();
    expect(lastBody()).toEqual({ staffAccountId: ben.id, expectedAssignedTo: anna.id });
  });

  it('before pickup also back to the list', async () => {
    show(list([parcel(1, { status: 'packed', pickedUpAt: null })]));
    fetchMock.mockResolvedValueOnce(json({ data: [anna] }));
    const dialog = await choose('Nobody (back to the list)');
    fetchMock.mockResolvedValueOnce(
      json({ data: parcel(1, { status: 'packed', assignedTo: null }) }),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Reassign' }));
    expect(await screen.findByText(/With nobody/)).toBeTruthy();
    expect(lastBody()).toEqual({ staffAccountId: null, expectedAssignedTo: anna.id });
  });

  it('changed meanwhile: the newest state is shown', async () => {
    show(list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(json({ data: [anna, ben] }));
    const dialog = await choose(ben.email);
    fetchMock
      .mockResolvedValueOnce(fail('CONFLICT', 409))
      .mockResolvedValueOnce(json({ data: parcel(1, { status: 'delivered' }) }));
    fireEvent.click(dialog.getByRole('button', { name: 'Reassign' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Reassign parcel SN-1' })).toBeNull(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the staff list failed: try again', async () => {
    show(list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    fireEvent.click(await screen.findByRole('button', { name: 'Reassign parcel SN-1' }));
    const dialog = within(await screen.findByRole('dialog'));
    fetchMock.mockResolvedValueOnce(json({ data: [ben] }));
    fireEvent.click(await dialog.findByRole('button', { name: 'Try again' }));
    expect(await dialog.findByRole('combobox')).toBeTruthy();
  });

  it('a declined refund can be tried again, one call for two clicks', async () => {
    show(
      list([parcel(1, { status: 'returning', refund: { status: 'failed', amountMinor: 2164 } })]),
    );
    expect(await screen.findByText('Refund of $21.64 was declined')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(
      json({
        data: parcel(1, {
          status: 'returning',
          refund: { status: 'succeeded', amountMinor: 2164 },
        }),
      }),
    );
    const button = screen.getByRole('button', { name: 'Try refund of parcel SN-1 again' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('Refunded $21.64')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a delivery without code is marked as checked once and leaves "Needs attention"', async () => {
    const flagged = {
      status: 'delivered',
      receivedBy: 'Jane',
      withoutCodeReason: 'Phone off',
      flaggedAt: '2026-11-25T11:00:00.000Z',
    } as const;
    show(list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(list([parcel(2, flagged)]));
    fireEvent.click(await screen.findByRole('button', { name: /Needs attention/ }));
    const link = await screen.findByRole('link', { name: 'Open order SN-2' });
    expect(link.getAttribute('href')).toBe(`/en/x/orders/${id(9)}`);
    expect(screen.getByText('Without code')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(
      json({ data: parcel(2, { ...flagged, flagCheckedAt: '2026-11-26T08:00:00.000Z' }) }),
    );
    const button = screen.getByRole('button', { name: 'Mark parcel SN-2 as checked' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('Nothing needs attention.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain(`/deliveries/${id(2)}/flag-check`);
  });

  it('a checked flag stays in "Needs attention" while the refund is declined', async () => {
    const both = {
      status: 'returning',
      withoutCodeReason: 'Phone off',
      flaggedAt: '2026-11-25T11:00:00.000Z',
      refund: { status: 'failed', amountMinor: 2704 },
    } as const;
    show(list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(list([parcel(3, both)]));
    fireEvent.click(await screen.findByRole('button', { name: /Needs attention/ }));
    fetchMock.mockResolvedValueOnce(
      json({ data: parcel(3, { ...both, flagCheckedAt: '2026-11-26T08:00:00.000Z' }) }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Mark parcel SN-3 as checked' }));
    expect(await screen.findByText('Without code, checked')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try refund of parcel SN-3 again' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark parcel SN-3 as checked' })).toBeNull();
  });

  it('error with retry, then empty; the other list', async () => {
    show(fail('INTERNAL', 500));
    fetchMock.mockResolvedValueOnce(list([]));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No parcels on the way.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(list([]));
    fireEvent.click(screen.getByRole('button', { name: /Needs attention/ }));
    expect(await screen.findByText('Nothing needs attention.')).toBeTruthy();
  });

  it('shows waiting_pickup tab with urgent hold-expiry badge and overdue tab with overdue badge', async () => {
    const soon = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const oldPickup = new Date(Date.now() - 6 * 86_400_000).toISOString();
    show(list([]));
    expect(await screen.findByText('No parcels on the way.')).toBeTruthy();

    fetchMock.mockResolvedValueOnce(
      list([
        parcel(4, {
          status: 'packed',
          pickedUpAt: null,
          assignedTo: null,
          authExpiresAt: soon,
        }),
      ]),
    );
    fireEvent.click(screen.getByRole('button', { name: /Waiting for pickup/ }));
    expect(await screen.findByText('Card hold expires soon')).toBeTruthy();
    expect(screen.getByText(/Hold expires/)).toBeTruthy();

    fetchMock.mockResolvedValueOnce(
      list([
        parcel(5, {
          status: 'picked_up',
          pickedUpAt: oldPickup,
        }),
      ]),
    );
    fireEvent.click(screen.getByRole('button', { name: /Overdue/ }));
    expect(await screen.findByText('Overdue', { selector: 'span' })).toBeTruthy();
  });

  it('opens directly on initialView when deep-linked from email (?view=overdue)', async () => {
    const oldPickup = new Date(Date.now() - 6 * 86_400_000).toISOString();
    fetchMock.mockResolvedValueOnce(
      list([parcel(6, { status: 'picked_up', pickedUpAt: oldPickup })]),
    );
    renderAdmin(<AllParcelsView locale="en" ordersPath="/en/x/orders" initialView="overdue" />);
    expect(await screen.findByText('Overdue', { selector: 'span' })).toBeTruthy();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('view=overdue');
  });
});
