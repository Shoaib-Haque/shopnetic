import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster, TooltipProvider } from '@shopnetic/ui';
import payouts from '../../../messages/en/payouts.json';
import common from '../../../messages/en/common.json';
import { AdminApiError, adminApi } from '@/features/admin-api/client';
import { emitStaffAlert } from '@/lib/staff-alert-event';
import { WalletCashoutsView } from './wallet-cashouts-view';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/features/admin-api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/features/admin-api/client')>();
  return { ...mod, adminApi: vi.fn() };
});
const api = vi.mocked(adminApi);

const ID = '01a2725f-622c-7f72-ae37-85b3dfefc775';
const T0 = '2026-12-01T10:00:00.000Z';
const row = (over: object = {}) => ({
  id: ID,
  amountMinor: 1500,
  status: 'requested',
  paidAt: null,
  cancelReason: null,
  createdAt: T0,
  updatedAt: T0,
  buyerAccountId: '01a2725f-622c-7f72-ae37-85b3dfefc770',
  buyerEmail: 'ana@example.test',
  balanceMinor: 1500,
  reference: null,
  adminAccountId: null,
  adminEmail: null,
  ...over,
});
const list = (items: unknown[]) => ({ data: items, meta: { nextCursor: null } });
const setOnline = (on: boolean) =>
  Object.defineProperty(window.navigator, 'onLine', { value: on, configurable: true });

beforeEach(() => {
  api.mockReset();
  setOnline(true);
});
afterEach(() => {
  cleanup();
  setOnline(true);
});

const page = () =>
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...payouts }} timeZone="UTC">
      <TooltipProvider>
        <WalletCashoutsView locale="en" root="/en/x7f2k9t3m1qp" />
        <Toaster />
      </TooltipProvider>
    </NextIntlClientProvider>,
  );

async function openPaid() {
  page();
  fireEvent.click(await screen.findByRole('button', { name: 'Mark paid' }));
  return screen.getByRole('dialog');
}

describe('Wallet cash-outs (plan/47 RT4, admin)', () => {
  it('lists open requests with buyer link, amount and balance; tabs ask by status', async () => {
    api.mockResolvedValueOnce(list([row()]));
    page();
    expect(await screen.findByText('$15.00')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ana@example.test' }).getAttribute('href')).toBe(
      '/en/x7f2k9t3m1qp/buyers/01a2725f-622c-7f72-ae37-85b3dfefc770',
    );
    expect(screen.getByText(/Wallet balance now \$15\.00/)).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/wallet/cashouts?status=requested', { raw: true });
    api.mockResolvedValueOnce(list([]));
    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(await screen.findByText('No cash-outs here.')).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/wallet/cashouts?', { raw: true });
  });

  it('shows which staff member paid a cash-out, and no such line while it waits', async () => {
    api.mockResolvedValueOnce(
      list([
        row({ status: 'paid', paidAt: T0, reference: 'TRX-1', adminEmail: 'staff@example.test' }),
        row({ id: '01a2725f-622c-7f72-ae37-85b3dfefc776' }),
      ]),
    );
    page();
    expect(await screen.findByText('By staff@example.test')).toBeTruthy();
    expect(screen.getAllByText(/^By /)).toHaveLength(1);
  });

  it('mark paid needs a reference; sends reference, day and expectedUpdatedAt once', async () => {
    api.mockResolvedValueOnce(list([row()]));
    const dialog = await openPaid();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Enter the payment reference.');
    fireEvent.change(within(dialog).getByLabelText('Day paid'), {
      target: { value: '2999-01-01' },
    });
    fireEvent.change(within(dialog).getByLabelText('Payment reference'), {
      target: { value: ' TRX-9 ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('The day cannot be in the future.');
    fireEvent.change(within(dialog).getByLabelText('Day paid'), {
      target: { value: '2026-12-01' },
    });

    let resolve: (v: unknown) => void = () => {};
    api.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const confirm = within(dialog).getByRole('button', { name: 'Mark paid' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await act(async () => {
      resolve(row({ status: 'paid', reference: 'TRX-9', paidAt: T0, balanceMinor: 0 }));
    });
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenLastCalledWith(`/wallet/cashouts/${ID}/paid`, {
      method: 'POST',
      body: { reference: 'TRX-9', paidOn: '2026-12-01', expectedUpdatedAt: T0 },
    });
    expect(await screen.findByText('Cash-out marked paid. The buyer was told.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('cashout-row')).toBeNull());
  });

  it('cancel needs a reason; a 409 refreshes the list', async () => {
    api.mockResolvedValueOnce(list([row()]));
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Enter a reason.');
    fireEvent.change(within(dialog).getByLabelText('Reason (shown to the buyer)'), {
      target: { value: 'No answer' },
    });
    api.mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    api.mockResolvedValueOnce(list([]));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    });
    expect(
      await screen.findByText('This request was changed by someone else. The list was refreshed.'),
    ).toBeTruthy();
    expect(await screen.findByText('No open cash-out requests.')).toBeTruthy();
  });

  it('balance now lower than the request: says so in the dialog', async () => {
    api.mockResolvedValueOnce(list([row()]));
    const dialog = await openPaid();
    fireEvent.change(within(dialog).getByLabelText('Payment reference'), {
      target: { value: 'TRX-1' },
    });
    api.mockRejectedValueOnce(new AdminApiError('WALLET_CASHOUT_OVER_BALANCE', 422));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    });
    expect(within(dialog).getByRole('alert').textContent).toContain('balance is now lower');
  });

  it('a new request on the bell reloads the list quietly; other alerts do not', async () => {
    api.mockResolvedValueOnce(list([]));
    page();
    expect(await screen.findByText('No open cash-out requests.')).toBeTruthy();
    act(() => emitStaffAlert('report.new'));
    expect(api).toHaveBeenCalledTimes(1);
    api.mockResolvedValueOnce(list([row()]));
    act(() => emitStaffAlert('wallet.cashout_requested'));
    expect(await screen.findByText('$15.00')).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(2);
    // A failed quiet reload keeps the list and shows no error.
    api.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    act(() => emitStaffAlert('wallet.cashout_requested'));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    expect(screen.getByText('$15.00')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('load errors: 403 permission words, 500 retry, offline connection words', async () => {
    api.mockRejectedValueOnce(new AdminApiError('FORBIDDEN', 403));
    page();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'You do not have permission to manage wallet cash-outs.',
    );
    cleanup();
    api.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    page();
    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't load cash-outs.");
    api.mockResolvedValueOnce(list([row()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('$15.00')).toBeTruthy();
    cleanup();
    setOnline(false);
    page();
    expect((await screen.findByRole('alert')).textContent).toContain('You are offline.');
  });

  it('shows a localized label instead of the raw buyer UUID when buyerEmail is null (RV-86)', async () => {
    const buyerAccountId = '01a2725f-622c-7f72-ae37-85b3dfefc770';
    api.mockResolvedValueOnce(list([row({ buyerEmail: null })]));
    page();
    expect(await screen.findByText('$15.00')).toBeTruthy();
    expect(screen.queryByText(buyerAccountId)).toBeNull();
    expect(screen.getByRole('link', { name: 'Unknown buyer (deleted)' })).toBeTruthy();
  });
});
