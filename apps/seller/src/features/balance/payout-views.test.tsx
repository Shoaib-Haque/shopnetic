import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderSeller } from '@/test/render';
import { BalanceView } from './balance-view';
import { ownPayout, payoutOverview } from './payout-fixtures';
import { PayoutOverview } from './payout-overview';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const terms = (accepted: boolean, version = 1) => ({
  version,
  effectiveAt: '2026-12-01T00:00:00.000Z',
  body: `Draft payout terms version ${version}.`,
  accepted,
  acceptedAt: accepted ? '2026-12-07T10:00:00.000Z' : null,
});

/** Answers by URL; `handlers` keys are "METHOD path-fragment". */
function route(handlers: Record<string, () => Response | Promise<Response>>) {
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = Object.keys(handlers).find((k) => {
      const [m, frag] = k.split(' ');
      return m === method && frag !== undefined && url.includes(frag);
    });
    if (key) return handlers[key]!();
    if (url.includes('/api/seller/balance/entries'))
      return json({ data: [], meta: { nextCursor: null } });
    throw new Error(`unexpected ${method} ${url}`);
  });
}

describe('PayoutOverview (plan/45 PO-T28, A1 and A3)', () => {
  it('eligible: next Monday with the amount; reserve and owed cards with dates', () => {
    renderSeller(
      <PayoutOverview
        locale="en"
        onOpenTerms={() => {}}
        overview={payoutOverview({
          balances: {
            escrowMinor: 1000,
            availableMinor: 2500,
            reserveMinor: 300,
            owedMinor: 200,
            payableMinor: 2300,
          },
          reserve: { percent: 10, days: 30 },
          nextReserveReleaseAt: '2026-12-20T00:00:00.000Z',
          owedSince: '2026-12-01T00:00:00.000Z',
        })}
      />,
    );
    expect(
      screen.getByText('Monday December 14, 2026: about $23.00 goes to your Stripe account.'),
    ).toBeTruthy();
    expect(within(screen.getByTestId('balance-reserve-card')).getByText('$3.00')).toBeTruthy();
    expect(screen.getByText('10% of each released sale is held for 30 days.')).toBeTruthy();
    expect(within(screen.getByTestId('balance-owed-card')).getByText('$2.00')).toBeTruthy();
    expect(screen.getByText(/Owed since/)).toBeTruthy();
  });

  it('not eligible: every reason in plain words with what to do', () => {
    const onOpenTerms = vi.fn();
    renderSeller(
      <PayoutOverview
        locale="en"
        onOpenTerms={onOpenTerms}
        overview={payoutOverview({
          eligible: false,
          reasons: [
            'seller_held',
            'stripe_not_ready',
            'terms_not_accepted',
            'bank_changed_recently',
            'below_minimum',
          ],
          holdReason: 'Many returns',
          bankHoldUntil: '2026-12-10T04:45:00.000Z',
          openMinor: 1200,
          lastFailureCode: 'platform_balance_low',
          terms: { version: 1, accepted: false },
        })}
      />,
    );
    expect(screen.getByText('No payout on Monday December 14, 2026:')).toBeTruthy();
    expect(screen.getByText(/on hold: Many returns/)).toBeTruthy();
    expect(screen.getByText('Finish your Stripe setup to get paid.')).toBeTruthy();
    expect(screen.getByText(/we wait until/)).toBeTruthy();
    expect(screen.getByText('Less than $10.00 to pay. It waits for the next payout.')).toBeTruthy();
    expect(screen.getByText(/\$12\.00 from an earlier payout is not sent yet/)).toBeTruthy();
    expect(screen.getByText(/delayed on our side/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read and accept' }));
    expect(onOpenTerms).toHaveBeenCalledTimes(1);
  });
});

describe('Payout terms on /balance (plan/45 PO-T29, A2)', () => {
  it('banner → dialog; Accept disabled until ticked; one request on double click; banner gone after', async () => {
    let accepted = false;
    let posts = 0;
    let releasePost!: () => void;
    route({
      'GET /payouts/overview': () =>
        json({
          data: payoutOverview(
            accepted
              ? {}
              : {
                  eligible: false,
                  reasons: ['terms_not_accepted'],
                  terms: { version: 1, accepted: false },
                },
          ),
        }),
      'GET /payouts/terms': () => json({ data: terms(accepted) }),
      'POST /payouts/terms/accept': async () => {
        posts += 1;
        await new Promise<void>((r) => (releasePost = r));
        accepted = true;
        return json({ data: terms(true) });
      },
    });
    renderSeller(<BalanceView locale="en" />);
    const banner = await screen.findByTestId('payout-terms-banner');
    fireEvent.click(within(banner).getByRole('button', { name: 'Read and accept' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Draft payout terms version 1.')).toBeTruthy();
    const accept = within(dialog).getByRole('button', { name: 'Accept' }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(accept.disabled).toBe(false);
    fireEvent.click(accept);
    fireEvent.click(accept);
    await waitFor(() => expect(posts).toBe(1));
    const post = fetchMock.mock.calls.find(([u]) => String(u).includes('/terms/accept'));
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ version: 1 });
    releasePost();
    await waitFor(() => expect(screen.queryByTestId('payout-terms-banner')).toBeNull());
    expect(posts).toBe(1);
  });

  it('terms changed while reading (409): says so and shows the new version', async () => {
    let version = 1;
    route({
      'GET /payouts/overview': () =>
        json({ data: payoutOverview({ terms: { version: 1, accepted: false } }) }),
      'GET /payouts/terms': () => json({ data: terms(false, version) }),
      'POST /payouts/terms/accept': () => {
        version = 2;
        return json({ error: { code: 'PAYOUT_TERMS_OUTDATED', message: 'x', status: 409 } }, 409);
      },
    });
    renderSeller(<BalanceView locale="en" openTerms />);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Draft payout terms version 1.');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    expect(
      await within(dialog).findByText(
        'The terms changed while you were reading. Read the new version.',
      ),
    ).toBeTruthy();
    expect(await within(dialog).findByText('Draft payout terms version 2.')).toBeTruthy();
    // The box is unticked again for the new text.
    expect(
      (within(dialog).getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('Payouts tab (plan/45 PO-T28)', () => {
  it('lists own payouts with status, method, transfer id and reference; Load more', async () => {
    route({
      'GET /payouts/overview': () => json({ data: payoutOverview() }),
      'GET /payouts/list?cursor=': () =>
        json({
          data: [
            {
              ...ownPayout,
              id: '00000000-0000-4000-8000-000000000203',
              method: 'outside_stripe',
              stripeTransferRef: null,
              reference: 'WIRE-9',
              runWeek: null,
              amountMinor: 100,
            },
          ],
          meta: { nextCursor: null },
        }),
      'GET /payouts/list': () =>
        json({
          data: [
            ownPayout,
            {
              ...ownPayout,
              id: '00000000-0000-4000-8000-000000000202',
              status: 'failed',
              stripeTransferRef: null,
              failureCode: 'account_invalid',
            },
          ],
          meta: { nextCursor: '00000000-0000-4000-8000-000000000202' },
        }),
    });
    renderSeller(<BalanceView locale="en" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Payouts' }));
    expect(await screen.findByText('tr_123')).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.getByText('Not sent yet')).toBeTruthy();
    expect(screen.getByText(/code account_invalid/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Bank reference: WIRE-9')).toBeTruthy();
    expect(screen.getByText(/Paid outside Stripe/)).toBeTruthy();
  });

  it('offline on the Payouts tab: says so and recovers with Try again', async () => {
    let offline = false;
    const online = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => !offline);
    route({
      'GET /payouts/overview': () => json({ data: payoutOverview() }),
      'GET /payouts/list': () => json({ data: [], meta: { nextCursor: null } }),
    });
    renderSeller(<BalanceView locale="en" />);
    await screen.findByText('Next payout');
    offline = true;
    fireEvent.click(screen.getByRole('tab', { name: 'Payouts' }));
    expect(await screen.findByText(/offline/i)).toBeTruthy();
    offline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No payouts yet.')).toBeTruthy();
    online.mockRestore();
  });
});
