import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { renderAdmin } from '@/test/render';
import { AdminApiError, adminApi } from '@/features/admin-api/client';
import { BuyerWalletCard } from './buyer-wallet-card';

vi.mock('@/features/admin-api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/features/admin-api/client')>();
  return { ...mod, adminApi: vi.fn() };
});
const api = vi.mocked(adminApi);
const BUYER = '01a2725f-622c-7f72-ae37-85b3dfefc770';
const CASHOUT = '01a2725f-622c-7f72-ae37-85b3dfefc775';
const T0 = '2026-12-01T10:00:00.000Z';
const wallet = {
  balanceMinor: 1500,
  openCashout: {
    id: CASHOUT,
    amountMinor: 1000,
    status: 'requested',
    paidAt: null,
    cancelReason: null,
    createdAt: T0,
    updatedAt: T0,
  },
  entries: [
    {
      id: '01a2725f-622c-7f72-ae37-85b3dfefc771',
      kind: 'credit_refund',
      amountMinor: 1500,
      createdAt: T0,
      orderNumber: null,
      returnNumber: 'R-1001',
      cashoutId: null,
    },
  ],
};

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe('Buyer page wallet card (plan/47 RT4)', () => {
  it('balance, open request with a link for wallet:manage, entries', async () => {
    api.mockResolvedValueOnce(wallet);
    renderAdmin(
      <BuyerWalletCard
        buyerId={BUYER}
        locale="en"
        cashoutsPath="/en/x7f2k9t3m1qp/payments/wallet-cashouts"
      />,
    );
    expect(await screen.findByText('Balance $15.00')).toBeTruthy();
    expect(screen.getByText(/Open cash-out request of \$10\.00 since Dec 1, 2026/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in cash-outs' }).getAttribute('href')).toBe(
      `/en/x7f2k9t3m1qp/payments/wallet-cashouts?target=${CASHOUT}`,
    );
    expect(screen.getByText('R-1001')).toBeTruthy();
    expect(screen.getByText('+$15.00')).toBeTruthy();
    expect(api).toHaveBeenCalledWith(`/buyers/${BUYER}/wallet`);
  });

  it('no link without wallet:manage', async () => {
    api.mockResolvedValueOnce(wallet);
    renderAdmin(<BuyerWalletCard buyerId={BUYER} locale="en" cashoutsPath={null} />);
    await screen.findByText('Balance $15.00');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('a failed load offers retry', async () => {
    api.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    renderAdmin(<BuyerWalletCard buyerId={BUYER} locale="en" cashoutsPath={null} />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      "We couldn't load the wallet.",
    );
    api.mockResolvedValueOnce({ ...wallet, openCashout: null, entries: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No wallet activity.')).toBeTruthy();
  });
});
