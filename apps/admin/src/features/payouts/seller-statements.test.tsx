// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import payoutsMessages from '../../../messages/en/payouts.json';
import { SellerStatements } from './seller-statements';
import { SELLER_ID, apiError, json } from './test-fixtures';

const NOV = {
  id: '00000000-0000-4000-8000-000000000401',
  month: '2026-11',
  createdAt: '2026-12-01T04:00:10.000Z',
  updatedAt: '2026-12-01T04:00:10.000Z',
};

function renderList(open = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={payoutsMessages}>
      <SellerStatements sellerId={SELLER_ID} locale="en" open={open} />
    </NextIntlClientProvider>,
  );
  return open;
}

describe('SellerStatements in the admin seller window (plan/45 P5, D2)', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it('lists months; CSV asks for a link for this seller and opens it', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ data: [NOV] }))
      .mockResolvedValueOnce(
        json({ data: { url: 'http://files.test/s.csv', expiresAt: '2026-12-07T10:01:00.000Z' } }),
      );
    const open = renderList();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Download the CSV statement for November 2026' }),
    );
    await waitFor(() => expect(open).toHaveBeenCalledWith('http://files.test/s.csv'));
    expect(String(spy.mock.calls[1]?.[0])).toContain(
      `/payments/payouts/sellers/${SELLER_ID}/statements/${NOV.id}/download?format=csv`,
    );
  });

  it('empty and failed states; a failed download says so', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ data: [] }));
    renderList();
    expect(await screen.findByText(/No statements yet/)).toBeTruthy();
    cleanup();

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(apiError(500, 'INTERNAL'))
      .mockResolvedValueOnce(json({ data: [NOV] }))
      .mockResolvedValueOnce(apiError(500, 'INTERNAL'));
    renderList();
    expect(await screen.findByText('Could not load the statements.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Download the PDF statement for November 2026' }),
    );
    expect(await screen.findByText('Could not open the file. Try again.')).toBeTruthy();
  });
});
