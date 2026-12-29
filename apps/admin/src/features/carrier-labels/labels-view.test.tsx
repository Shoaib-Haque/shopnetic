import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { adminLabelListSchema, type AdminLabelList } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import {
  correctLabel,
  listLabels,
  listOneLabel,
  markLabelChecked,
  payCarrierBill,
  voidLabel,
} from './api';
import { LabelsView } from './labels-view';

vi.mock('./api', async (importOriginal) => {
  const real = await importOriginal<typeof import('./api')>();
  return {
    ...real,
    listLabels: vi.fn(),
    listOneLabel: vi.fn(),
    voidLabel: vi.fn(),
    correctLabel: vi.fn(),
    payCarrierBill: vi.fn(),
    markLabelChecked: vi.fn(),
    switchToOwnStaff: vi.fn(),
  };
});

const AT = '2026-12-17T10:00:00.000Z';
const uuid = (n: number) => `0b1a0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, patch: object = {}) => ({
  id: uuid(n),
  kind: 'outbound',
  status: 'bought',
  parcelId: uuid(100 + n),
  boxNo: 1,
  subOrderId: uuid(200 + n),
  orderId: uuid(300 + n),
  orderNumber: `SN-261217-AAA${n}`,
  sellerId: uuid(400),
  shopName: 'Acme Shop',
  carrier: 'USPS',
  service: 'Ground Advantage',
  estDays: 3,
  trackingNo: `9400${n}`,
  costMinor: 812,
  shippingFeeMinor: 599,
  weightG: 1200,
  failureCode: null,
  tries: 1,
  attention: false,
  createdAt: AT,
  boughtAt: AT,
  failedAt: null,
  voidRequestedAt: null,
  voidedAt: null,
  ...patch,
});
const page = (patch: object = {}): AdminLabelList =>
  adminLabelListSchema.parse({
    items: [
      row(1),
      row(2, {
        status: 'failed',
        failureCode: 'payment_declined',
        attention: true,
        trackingNo: null,
      }),
    ],
    nextCursor: null,
    attentionCount: 1,
    owedMinor: 2500,
    ...patch,
  });

const show = async (canManage = true): Promise<void> => {
  renderAdmin(<LabelsView locale="en" root="/en/x7f2k9t3m1qp" canManage={canManage} />);
  await screen.findByText('SN-261217-AAA1');
};
const type = (label: string | RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

beforeEach(() => {
  vi.mocked(listLabels).mockResolvedValue(page());
  vi.mocked(listOneLabel).mockResolvedValue({
    row: page().items[0] ?? null,
    attentionCount: 1,
    owedMinor: 2500,
  });
  vi.mocked(voidLabel).mockResolvedValue(undefined);
  vi.mocked(correctLabel).mockResolvedValue(undefined);
  vi.mocked(payCarrierBill).mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('LabelsView list', () => {
  it('shows each label with cost, buyer fee, failure text, attention count and what is owed', async () => {
    await show();
    const first = screen.getByTestId(`label-${uuid(1)}`);
    expect(within(first).getByText('$8.12')).toBeTruthy();
    expect(within(first).getByText('$5.99')).toBeTruthy();
    expect(within(first).getByText(/USPS Ground Advantage · 94001/)).toBeTruthy();
    expect(within(first).getByRole('link', { name: 'SN-261217-AAA1' }).getAttribute('href')).toBe(
      `/en/x7f2k9t3m1qp/orders/${uuid(301)}`,
    );
    const second = screen.getByTestId(`label-${uuid(2)}`);
    expect(within(second).getByText("The buyer's card was declined.")).toBeTruthy();
    expect(within(second).getByText('Needs attention')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Needs attention (1)' })).toBeTruthy();
    expect(screen.getByTestId('owed').textContent).toBe('$25.00');
  });

  it('names return labels by their return, without a fee, and offers only what applies', async () => {
    const ret = { parcelId: null, boxNo: null, kind: 'return', returnNumber: 'RT-261221-AAAAAA' };
    vi.mocked(listLabels).mockResolvedValue(
      page({
        items: [
          row(1),
          row(3, { ...ret, firstScanAt: null }),
          row(4, { ...ret, firstScanAt: AT, attention: true, attentionReason: 'carrier_problem' }),
          row(6, { ...ret, firstScanAt: null, status: 'failed', failureCode: 'no_rate' }),
          row(5, {
            ...ret,
            kind: 'send_back',
            status: 'pending',
            returnNumber: 'RT-261221-BBBBBB',
          }),
        ],
      }),
    );
    await show();
    const of = (n: number) => within(screen.getByTestId(`label-${uuid(n)}`));
    const names = (n: number) =>
      of(n)
        .queryAllByRole('button')
        .map((b) => b.textContent);
    expect(names(1)).toEqual(['Void', 'Correction']);

    expect(of(3).getByText('Return')).toBeTruthy();
    expect(of(3).getByRole('link', { name: 'RT-261221-AAAAAA' }).getAttribute('href')).toBe(
      '/en/x7f2k9t3m1qp/returns?return=RT-261221-AAAAAA',
    );
    expect(of(3).getByText('Nothing yet: paid when used')).toBeTruthy();
    expect(of(3).queryByText('$8.12')).toBeNull();
    expect(of(3).queryByText('Buyer paid for shipping')).toBeNull();
    expect(names(3)).toEqual([]);

    expect(of(6).getByText('Nothing: not bought')).toBeTruthy();
    expect(of(6).queryByText('Nothing yet: paid when used')).toBeNull();

    expect(of(4).getByText('$8.12')).toBeTruthy();
    expect(names(4)).toEqual(['Correction', 'Mark as checked']);
    expect(
      of(4).getByRole('button', { name: 'Mark the label of RT-261221-AAAAAA as checked' }),
    ).toBeTruthy();

    expect(of(5).getByText('Send-back')).toBeTruthy();
    expect(of(5).getByText('Waiting to be bought')).toBeTruthy();
  });

  it('asks again with the attention view and the filters, never showing the old rows', async () => {
    await show();
    let resolve: (v: AdminLabelList) => void = () => undefined;
    vi.mocked(listLabels).mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (1)' }));
    await waitFor(() => expect(screen.queryByText('SN-261217-AAA1')).toBeNull());
    expect(vi.mocked(listLabels)).toHaveBeenLastCalledWith({ attention: true });
    resolve(page({ items: [row(2, { attention: true, status: 'failed' })] }));
    await screen.findByText('SN-261217-AAA2');

    type('Created on', '2026-12-17');
    await waitFor(() =>
      expect(vi.mocked(listLabels)).toHaveBeenLastCalledWith({
        attention: true,
        day: '2026-12-17',
      }),
    );
  });

  it('debounces the carrier filter', async () => {
    await show();
    vi.mocked(listLabels).mockClear();
    type('Carrier', 'UPS');
    await waitFor(
      () =>
        expect(vi.mocked(listLabels)).toHaveBeenLastCalledWith({
          attention: false,
          carrier: 'UPS',
        }),
      { timeout: 2000 },
    );
    expect(vi.mocked(listLabels)).toHaveBeenCalledTimes(1);
  });

  it('shows an empty line per view', async () => {
    vi.mocked(listLabels).mockResolvedValue(page({ items: [], attentionCount: 0 }));
    renderAdmin(<LabelsView locale="en" root="/r" canManage />);
    expect(await screen.findByText('No labels match these filters.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (0)' }));
    expect(await screen.findByText('Nothing needs attention.')).toBeTruthy();
  });

  it('without shipping:manage shows no void, correction or bill buttons', async () => {
    await show(false);
    expect(screen.queryByRole('button', { name: /Void/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Correction/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bill paid' })).toBeNull();
  });
});

describe('LabelsView writes', () => {
  it('voids after the confirm, then changes only that row and the totals (RV-40)', async () => {
    vi.mocked(listOneLabel).mockResolvedValue({
      row: page({ items: [row(1, { status: 'void_pending' })] }).items[0] ?? null,
      attentionCount: 0,
      owedMinor: 1700,
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Void the label of SN-261217-AAA1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Void label' }));
    await waitFor(() => expect(vi.mocked(voidLabel)).toHaveBeenCalledWith(uuid(1)));
    await waitFor(() => expect(screen.getByTestId('owed').textContent).toBe('$17.00'));
    expect(vi.mocked(listOneLabel)).toHaveBeenCalledWith(uuid(1), { attention: false });
    expect(vi.mocked(listLabels)).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Void the label of SN-261217-AAA1' })).toBeNull();
    expect(screen.getByTestId(`label-${uuid(2)}`)).toBeTruthy();
  });

  it('takes the row out when the filters no longer show it', async () => {
    vi.mocked(listOneLabel).mockResolvedValue({ row: null, attentionCount: 0, owedMinor: 0 });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Void the label of SN-261217-AAA1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Void label' }));
    await waitFor(() => expect(screen.queryByTestId(`label-${uuid(1)}`)).toBeNull());
    expect(screen.getByTestId(`label-${uuid(2)}`)).toBeTruthy();
  });

  it('books a correction both ways and keeps the reference required', async () => {
    await show();
    const open = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Correction for the label of SN-261217-AAA1' }),
      );
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Book correction' }));
    expect(await screen.findByText('Enter a reference.')).toBeTruthy();
    expect(screen.getByText('Enter an amount.')).toBeTruthy();
    type('Amount ($)', '1.50');
    type('Reference', 'ADJ-1');
    fireEvent.click(screen.getByRole('button', { name: 'Book correction' }));
    await waitFor(() =>
      expect(vi.mocked(correctLabel)).toHaveBeenCalledWith(uuid(1), {
        amountMinor: 150,
        reference: 'ADJ-1',
        note: '',
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Book correction' })).toBeNull(),
    );
    await screen.findByText('SN-261217-AAA1');
    open();
    fireEvent.click(await screen.findByLabelText('gave money back'));
    type('Amount ($)', '0.75');
    type('Reference', 'ADJ-2');
    fireEvent.click(screen.getByRole('button', { name: 'Book correction' }));
    await waitFor(() =>
      expect(vi.mocked(correctLabel)).toHaveBeenLastCalledWith(uuid(1), {
        amountMinor: -75,
        reference: 'ADJ-2',
        note: '',
      }),
    );
  });

  it('refuses a bill of 0 or above what is owed before sending', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Bill paid' }));
    type('Amount ($)', '0');
    type('Reference', 'BILL-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Book payment' }));
    expect(await screen.findByText('Enter at least $0.01.')).toBeTruthy();
    type('Amount ($)', '25.01');
    expect(await screen.findByText('This is more than is owed ($25.00).')).toBeTruthy();
    expect(vi.mocked(payCarrierBill)).not.toHaveBeenCalled();
    type('Amount ($)', '25');
    fireEvent.click(screen.getByRole('button', { name: 'Book payment' }));
    await waitFor(() =>
      expect(vi.mocked(payCarrierBill)).toHaveBeenCalledWith({
        amountMinor: 2500,
        reference: 'BILL-1',
        note: '',
      }),
    );
  });

  it('shows the server refusal of a bill above owed in the form', async () => {
    await show();
    vi.mocked(payCarrierBill).mockRejectedValueOnce(
      new AdminApiError('CARRIER_BILL_ABOVE_OWED', 422),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bill paid' }));
    type('Amount ($)', '10');
    type('Reference', 'BILL-2');
    fireEvent.click(await screen.findByRole('button', { name: 'Book payment' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This is more than is owed to the carrier ($25.00).',
    );
    expect(screen.getByLabelText('Reference')).toHaveProperty('value', 'BILL-2');
  });

  it('a stale write closes the dialog, tells why and shows the label as it is now', async () => {
    await show();
    vi.mocked(correctLabel).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    fireEvent.click(
      screen.getByRole('button', { name: 'Correction for the label of SN-261217-AAA1' }),
    );
    type('Amount ($)', '1');
    type('Reference', 'ADJ-3');
    fireEvent.click(await screen.findByRole('button', { name: 'Book correction' }));
    expect(
      await screen.findByText(
        'This label changed in the meantime. The list shows its latest state.',
      ),
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Book correction' })).toBeNull(),
    );
    await waitFor(() => expect(vi.mocked(listOneLabel)).toHaveBeenCalledTimes(1));
  });

  it('offline: keeps the form and says so', async () => {
    await show();
    vi.mocked(correctLabel).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    fireEvent.click(
      screen.getByRole('button', { name: 'Correction for the label of SN-261217-AAA1' }),
    );
    type('Amount ($)', '1');
    type('Reference', 'ADJ-4');
    fireEvent.click(await screen.findByRole('button', { name: 'Book correction' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You are offline. Check your connection and try again.',
    );
    expect(screen.getByLabelText('Reference')).toHaveProperty('value', 'ADJ-4');
  });

  it('a double click sends one request', async () => {
    await show();
    let resolve: () => void = () => undefined;
    vi.mocked(voidLabel).mockReturnValueOnce(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Void the label of SN-261217-AAA1' }));
    const confirm = await screen.findByRole('button', { name: 'Void label' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    resolve();
    await waitFor(() => expect(vi.mocked(voidLabel)).toHaveBeenCalledTimes(1));
  });

  it('a failed load shows the error with a retry', async () => {
    vi.mocked(listLabels).mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    renderAdmin(<LabelsView locale="en" root="/r" canManage />);
    expect(await screen.findByText('Could not do this. Please try again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('SN-261217-AAA1')).toBeTruthy();
  });

  it('shows attention reasons and Mark as checked on inspection flags with required note and 409 refresh', async () => {
    const flagged = adminLabelListSchema.parse({
      items: [
        row(1, {
          attention: true,
          attentionReason: 'carrier_problem',
        }),
        row(2, { attention: true, attentionReason: 'no_scan' }),
      ],
      nextCursor: null,
      attentionCount: 2,
      owedMinor: 0,
    });
    vi.mocked(listLabels).mockResolvedValue(flagged);
    renderAdmin(<LabelsView locale="en" root="/r" canManage />);
    expect(await screen.findByText('Carrier problem')).toBeTruthy();
    expect(screen.getByText('No scan in 7 days')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Mark the label of SN-261217-AAA1 as checked' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Mark label of order SN-261217-AAA2 as checked' }),
    ).toBeNull();

    vi.mocked(markLabelChecked).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    fireEvent.click(
      screen.getByRole('button', { name: 'Mark the label of SN-261217-AAA1 as checked' }),
    );
    const submit = await screen.findByRole('button', { name: 'Mark as checked' });
    fireEvent.click(submit);
    expect(await screen.findByText('Enter a note.')).toBeTruthy();
    expect(vi.mocked(markLabelChecked)).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: '  checked with carrier  ' },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(vi.mocked(markLabelChecked)).toHaveBeenCalledWith(uuid(1), {
        note: 'checked with carrier',
      }),
    );
    await waitFor(() => expect(vi.mocked(listOneLabel)).toHaveBeenCalledTimes(1));
  });
});
