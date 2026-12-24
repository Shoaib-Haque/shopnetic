import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShopPolicy } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import { getSellerShopPolicy, setSellerShopPolicyText } from './api';
import { SellerShopPolicySection } from './seller-shop-policy-section';

vi.mock('./api', () => ({ getSellerShopPolicy: vi.fn(), setSellerShopPolicyText: vi.fn() }));
const getMock = vi.mocked(getSellerShopPolicy);
const setMock = vi.mocked(setSellerShopPolicyText);

const POLICY: ShopPolicy = {
  version: 2,
  handlingDays: 3,
  warrantyKind: 'months',
  warrantyMonths: 6,
  returnNote: 'Keep the box.',
  ownText: 'Message me on WhatsApp',
  textHidden: null,
  since: '2026-12-24T10:00:00.000Z',
};

const SELLER = '01a21093-03a8-7fa3-b0c5-86be587b2d49';

/** plan/53 SD2 (SD-T20): admin seller window card. */
describe('SellerShopPolicySection (plan/53 SD2)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the policy and hides the text with a reason', async () => {
    getMock.mockResolvedValueOnce(POLICY);
    setMock.mockResolvedValueOnce({
      ...POLICY,
      textHidden: { at: POLICY.since, reason: 'Off-platform contact' },
    });
    renderAdmin(<SellerShopPolicySection sellerId={SELLER} sellerName="Sol" />);

    expect(await screen.findByText('Version 2, in force since Dec 24, 2026')).toBeInTheDocument();
    expect(screen.getByText('Ships within 3 days · 6 months seller warranty')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide text' }));
    const box = await screen.findByLabelText(/Reason/);
    fireEvent.change(box, { target: { value: 'Off-platform contact' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide text' }).at(-1)!);

    await waitFor(() =>
      expect(setMock).toHaveBeenCalledWith(SELLER, true, {
        expectedVersion: 2,
        reason: 'Off-platform contact',
      }),
    );
    expect(await screen.findByTestId('admin-policy-hidden')).toHaveTextContent(
      'Off-platform contact',
    );
    expect(screen.getByRole('button', { name: 'Show again' })).toBeInTheDocument();
  });

  it('a stale version shows the message in the dialog and reloads the card', async () => {
    getMock.mockResolvedValueOnce(POLICY).mockResolvedValueOnce({ ...POLICY, version: 3 });
    setMock.mockRejectedValueOnce(new AdminApiError('SHOP_POLICY_STALE', 409));
    renderAdmin(<SellerShopPolicySection sellerId={SELLER} sellerName="Sol" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide text' }));
    fireEvent.change(await screen.findByLabelText(/Reason/), {
      target: { value: 'Bad text here' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide text' }).at(-1)!);
    expect(await screen.findByText(/changed the policy in the meantime/)).toBeInTheDocument();
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });

  it('no saved policy: says so, no buttons', async () => {
    getMock.mockResolvedValueOnce(null);
    renderAdmin(<SellerShopPolicySection sellerId={SELLER} sellerName="Sol" />);
    expect(
      await screen.findByText('The seller has not saved any shop policies.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide text' })).not.toBeInTheDocument();
  });

  it('a failed load shows Try again', async () => {
    getMock.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500)).mockResolvedValueOnce(POLICY);
    renderAdmin(<SellerShopPolicySection sellerId={SELLER} sellerName="Sol" />);
    expect(await screen.findByText("Couldn't load the shop policies.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('admin-policy-own-text')).toHaveTextContent('WhatsApp');
  });
});
