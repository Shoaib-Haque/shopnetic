// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import payoutsMessages from '../../../messages/en/payouts.json';
import { SellerPayoutsSection } from './seller-payouts-section';
import { SELLER_ID, apiError, json, summary } from './test-fixtures';

function renderSection() {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={payoutsMessages}>
      <SellerPayoutsSection
        sellerId={SELLER_ID}
        sellerName="Apex Sellers"
        locale="en"
        payoutsHref="/en/x/payments/payouts?seller=1"
      />
    </NextIntlClientProvider>,
  );
}

describe('SellerPayoutsSection (plan/45 P3, C2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => cleanup());

  it('shows balances, reasons in words and the last payout; hold needs a reason and sends once', async () => {
    let resolveHold!: (r: Response) => void;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ data: summary() }))
      .mockImplementationOnce(() => new Promise((r) => (resolveHold = r)));
    renderSection();

    expect(await screen.findByText('Payout terms not accepted')).toBeTruthy();
    expect(screen.getAllByText('$25.00').length).toBeGreaterThan(0);
    expect(screen.getByText('tr_123')).toBeTruthy();
    expect(screen.queryByText('Owes')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hold payouts' }));
    const dialogConfirm = within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Hold payouts',
    });
    fireEvent.click(dialogConfirm);
    expect(await screen.findByText('Enter a reason (at least 3 characters).')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Many returns' } });
    // Editing the field clears the old message (seen on review 2026-12-07).
    expect(screen.queryByText('Enter a reason (at least 3 characters).')).toBeNull();
    fireEvent.click(dialogConfirm);
    fireEvent.click(dialogConfirm);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const [url, init] = fetchSpy.mock.calls[1] ?? [];
    expect(String(url)).toContain(`/payments/payouts/sellers/${SELLER_ID}/hold`);
    expect(JSON.parse(String(init?.body))).toEqual({
      reason: 'Many returns',
      expectedUpdatedAt: '2026-12-07T04:00:00.000Z',
    });

    resolveHold(
      json({
        data: summary({
          reasons: ['seller_held', 'terms_not_accepted'],
          setting: {
            ...summary().setting,
            hold: true,
            holdReason: 'Many returns',
            heldAt: '2026-12-07T05:00:00.000Z',
            heldByName: 'admin@shopnetic.test',
          },
        }),
      }),
    );
    expect(await screen.findByRole('button', { name: 'Release hold' })).toBeTruthy();
    expect(screen.getByText(/Reason: Many returns/)).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('409: closes the dialog, reloads and says someone else changed the seller (C4)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ data: summary() }))
      .mockResolvedValueOnce(apiError(409, 'CONFLICT'))
      .mockResolvedValueOnce(
        json({
          data: summary({
            setting: {
              ...summary().setting,
              reservePercent: 20,
              reserveDays: 14,
              reserveReason: 'Other admin',
            },
          }),
        }),
      );
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Set reserve' }));
    fireEvent.change(screen.getByLabelText('Percent (0–50)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Days (1–180)'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'New seller' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        'This seller was changed by someone else. The newest values are shown.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Reserve: 20% for 14 days/)).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('outside Stripe: checks the limit in the browser, then shows the newest limit on a 422', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ data: summary() }))
      .mockResolvedValueOnce(apiError(422, 'PAYOUT_AMOUNT_TOO_HIGH'))
      .mockResolvedValueOnce(
        json({ data: summary({ balances: { ...summary().balances, payableMinor: 1000 } }) }),
      );
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Record payment outside Stripe' }));
    fireEvent.change(screen.getByLabelText('Amount (USD)'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Bank reference'), { target: { value: 'WIRE-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(
      await screen.findByText('Amount is more than the seller can be paid ($25.00).'),
    ).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Amount (USD)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(
      await screen.findByText('Amount is more than the seller can be paid ($10.00).'),
    ).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('hidden for staff without payout:read; no actions without payout:manage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(apiError(403, 'FORBIDDEN'));
    const { container } = renderSection();
    await waitFor(() =>
      expect(container.querySelector('[data-testid="seller-payouts-section"]')).toBeNull(),
    );
    await waitFor(() => expect(screen.queryByText('Payouts')).toBeNull());
    cleanup();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      json({ data: summary({ can: { manage: false, pause: false } }) }),
    );
    renderSection();
    expect(await screen.findByText('Payout terms not accepted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Hold payouts' })).toBeNull();
  });

  it('offline: a load failure says so and offers Try again', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(json({ data: summary() }));
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderSection();
    expect(await screen.findByText('You are offline. Reconnect and try again.')).toBeTruthy();
    online.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Payout terms not accepted')).toBeTruthy();
  });
});
