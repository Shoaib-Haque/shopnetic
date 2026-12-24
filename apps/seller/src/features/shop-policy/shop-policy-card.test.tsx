import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import type { ShopPolicy } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { ShopPolicyCard } from './shop-policy-card';

const V1: ShopPolicy = {
  version: 1,
  handlingDays: 2,
  warrantyKind: 'months',
  warrantyMonths: 12,
  returnNote: 'Keep the box.',
  ownText: null,
  textHidden: null,
  since: '2026-12-24T10:00:00.000Z',
};

const fetchMock = () => global.fetch as ReturnType<typeof vi.fn>;
const okWith = (policy: ShopPolicy | null) => ({
  ok: true,
  status: 200,
  json: async () => ({ data: { policy } }),
});

/** plan/53 SD2: shop policies form (SD-P7, SD-T18..SD-T20). */
describe('ShopPolicyCard (plan/53 SD2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('shows the version in force and saves a change with the version guard', async () => {
    fetchMock().mockResolvedValueOnce(okWith({ ...V1, version: 2, ownText: 'Hand packed.' }));
    renderSeller(<ShopPolicyCard initial={V1} />);

    expect(screen.getByTestId('shop-policy-version')).toHaveTextContent('Version 1');
    expect(screen.getByTestId('sp-months')).toHaveValue('12');
    expect(screen.getByTestId('sp-return-note')).toHaveValue('Keep the box.');
    fireEvent.change(screen.getByTestId('sp-own-text'), { target: { value: 'Hand packed.' } });
    fireEvent.click(screen.getByTestId('btn-save-shop-policy'));

    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock().mock.calls[0] ?? [];
    expect(url).toBe('/api/seller/me/policy');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({
      policy: {
        handlingDays: 2,
        warrantyKind: 'months',
        warrantyMonths: 12,
        returnNote: 'Keep the box.',
        ownText: 'Hand packed.',
      },
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.getByTestId('shop-policy-version')).toHaveTextContent('Version 2'),
    );
  });

  it('first save sends version 0; a bad month count is caught before sending', async () => {
    renderSeller(<ShopPolicyCard initial={null} />);
    expect(screen.queryByTestId('shop-policy-version')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sp-months')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-save-shop-policy'));
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock().mock.calls[0]?.[1].body).expectedVersion).toBe(0);
  });

  it('months over 36 show a message and send nothing', () => {
    renderSeller(<ShopPolicyCard initial={V1} />);
    fireEvent.change(screen.getByTestId('sp-months'), { target: { value: '40' } });
    fireEvent.click(screen.getByTestId('btn-save-shop-policy'));
    expect(fetchMock()).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a whole number of months from 1 to 36.')).toBeInTheDocument();
  });

  it('contact details refused by the API are shown on the right field', async () => {
    fetchMock().mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({
        error: {
          code: 'CONTACT_DETAILS_NOT_ALLOWED',
          fields: [{ field: 'policy.ownText', rule: 'contact_details', message: 'x' }],
        },
      }),
    });
    renderSeller(<ShopPolicyCard initial={V1} />);
    fireEvent.change(screen.getByTestId('sp-own-text'), { target: { value: 'mail me@x.com' } });
    fireEvent.click(screen.getByTestId('btn-save-shop-policy'));
    await waitFor(() =>
      expect(screen.getByTestId('sp-own-text')).toHaveAttribute('aria-invalid', 'true'),
    );
    expect(screen.getByText(/Remove emails, phone numbers/)).toBeInTheDocument();
    expect(screen.getByTestId('sp-return-note')).toHaveAttribute('aria-invalid', 'false');
  });

  it('409 shows the conflict banner; Reload loads the newer version', async () => {
    fetchMock()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
      .mockResolvedValueOnce(okWith({ ...V1, version: 3, handlingDays: 4 }));
    renderSeller(<ShopPolicyCard initial={V1} />);
    fireEvent.click(screen.getByTestId('btn-save-shop-policy'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('another window'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(screen.getByTestId('shop-policy-version')).toHaveTextContent('Version 3'),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('text hidden by staff shows the reason', () => {
    renderSeller(
      <ShopPolicyCard
        initial={{ ...V1, textHidden: { at: V1.since, reason: 'Off-platform offer' } }}
      />,
    );
    expect(screen.getByTestId('shop-policy-hidden')).toHaveTextContent('Off-platform offer');
  });

  it('a failed load shows Try again, which loads the policy', async () => {
    fetchMock().mockResolvedValueOnce(okWith(V1));
    renderSeller(<ShopPolicyCard initial={null} loadFailed />);
    expect(screen.queryByTestId('btn-save-shop-policy')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('btn-save-shop-policy')).toBeInTheDocument());
    expect(screen.getByTestId('sp-months')).toHaveValue('12');
  });
});
