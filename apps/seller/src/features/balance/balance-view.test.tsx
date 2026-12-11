import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellerStripePayouts, SellerWithShop } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { payoutOverview } from './payout-fixtures';
import { DashboardView } from '../shop/dashboard-view';
import { BalanceView } from './balance-view';
import { StripePayoutsCard } from './stripe-payouts-card';

const defaultPayouts: SellerStripePayouts = {
  status: 'not_set_up',
  accountRef: null,
  detailsSubmitted: false,
  payoutsEnabled: false,
  requirementsDue: [],
  disabledReason: null,
  updatedAt: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BalanceView', () => {
  it('shows pending/available cards from the payout overview, entries with order link, and filters by bucket', async () => {
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.endsWith('/api/seller/payouts/overview')) {
        return json({
          data: payoutOverview({
            balances: {
              escrowMinor: 1800,
              availableMinor: 900,
              reserveMinor: 0,
              owedMinor: 0,
              payableMinor: 900,
            },
          }),
        });
      }
      if (s.includes('bucket=available')) {
        return json({ data: [], meta: { nextCursor: null } });
      }
      return json({
        data: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            journalId: '00000000-0000-4000-8000-000000000002',
            journalType: 'sale',
            bucket: 'escrow',
            refType: 'sub_order',
            refId: '00000000-0000-4000-8000-000000000003',
            orderNumber: 'SN-101',
            debitMinor: 0,
            creditMinor: 1800,
            netMinor: 1800,
            currency: 'USD',
            description: null,
            returnInfo: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
          // plan/47 RT3: a return refund and its commission given back.
          {
            id: '00000000-0000-4000-8000-000000000011',
            journalId: '00000000-0000-4000-8000-000000000012',
            journalType: 'refund',
            bucket: 'escrow',
            refType: 'refund',
            refId: '00000000-0000-4000-8000-000000000013',
            orderNumber: 'SN-102',
            debitMinor: 1499,
            creditMinor: 0,
            netMinor: -1499,
            currency: 'USD',
            description: 'return:RT-261212-ABCDEF',
            returnInfo: {
              returnNumber: 'RT-261212-ABCDEF',
              sellerPickupFeeMinor: 499,
              adminFeeMinor: 20,
            },
            createdAt: '2026-11-27T10:00:00.000Z',
          },
          {
            id: '00000000-0000-4000-8000-000000000021',
            journalId: '00000000-0000-4000-8000-000000000022',
            journalType: 'commission_reversal',
            bucket: 'escrow',
            refType: 'refund',
            refId: '00000000-0000-4000-8000-000000000013',
            orderNumber: 'SN-102',
            debitMinor: 0,
            creditMinor: 80,
            netMinor: 80,
            currency: 'USD',
            description: 'return:RT-261212-ABCDEF',
            returnInfo: {
              returnNumber: 'RT-261212-ABCDEF',
              sellerPickupFeeMinor: 499,
              adminFeeMinor: 20,
            },
            createdAt: '2026-11-27T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null },
      });
    });

    renderSeller(<BalanceView locale="en" initialPayouts={defaultPayouts} />);
    expect(await screen.findByText('$18.00')).toBeTruthy();
    expect(screen.getByText('Return RT-261212-ABCDEF refund')).toBeTruthy();
    expect(screen.getByText('Return RT-261212-ABCDEF commission back')).toBeTruthy();
    expect(screen.getByText(/Includes return pickup fee \$4\.99/)).toBeTruthy();
    expect(screen.getByText(/Refund admin fee \$0\.20 kept/)).toBeTruthy();
    expect(screen.getByText('$9.00')).toBeTruthy();
    // Reserve and Owed only show when they matter.
    expect(screen.queryByTestId('balance-reserve-card')).toBeNull();
    expect(screen.queryByTestId('balance-owed-card')).toBeNull();
    expect(screen.getByRole('link', { name: 'Order SN-101' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Available' }));
    await waitFor(() => expect(screen.getByText('No balance entries yet.')).toBeTruthy());
  });

  it('shows error state and retries', async () => {
    let fail = true;
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (fail) return json({ error: { code: 'INTERNAL' } }, 500);
      if (s.endsWith('/api/seller/payouts/overview')) return json({ data: payoutOverview() });
      if (s.includes('/api/seller/payouts/stripe')) return json({ data: defaultPayouts });
      return json({ data: [], meta: { nextCursor: null } });
    });

    renderSeller(<BalanceView locale="en" initialPayouts={defaultPayouts} />);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2),
    );
    fail = false;
    for (const b of screen.getAllByRole('button', { name: 'Try again' })) fireEvent.click(b);
    expect(await screen.findByText('No balance entries yet.')).toBeTruthy();
    expect(await screen.findByText('Next payout')).toBeTruthy();
  });
});

describe('StripePayoutsCard', () => {
  it('renders all 4 payout states with plain-word due requirements', () => {
    const first = renderSeller(<StripePayoutsCard initialPayouts={defaultPayouts} />);
    expect(screen.getByText('Not set up')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Set up with Stripe' })).toBeTruthy();
    first.unmount();

    const second = renderSeller(
      <StripePayoutsCard
        initialPayouts={{
          ...defaultPayouts,
          status: 'setup_not_finished',
          accountRef: 'acct_1',
          requirementsDue: ['external_account'],
          disabledReason: 'requirements.past_due',
        }}
      />,
    );
    expect(screen.getByText('Setup not finished')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finish setup' })).toBeTruthy();
    expect(screen.getByText('Bank account details')).toBeTruthy();
    expect(screen.queryByText('Required verification details are past due.')).toBeNull();
    second.unmount();

    const third = renderSeller(
      <StripePayoutsCard
        initialPayouts={{
          ...defaultPayouts,
          status: 'ready',
          accountRef: 'acct_1',
          detailsSubmitted: true,
          payoutsEnabled: true,
          requirementsDue: [],
        }}
      />,
    );
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Stripe dashboard' })).toBeTruthy();
    third.unmount();

    renderSeller(
      <StripePayoutsCard
        initialPayouts={{
          ...defaultPayouts,
          status: 'restricted',
          accountRef: 'acct_1',
          detailsSubmitted: true,
          payoutsEnabled: false,
          requirementsDue: ['individual.verification.document'],
          disabledReason: 'requirements.past_due',
        }}
      />,
    );
    expect(screen.getByText('Restricted')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update details on Stripe' })).toBeTruthy();
    expect(screen.getByText('Photo ID document')).toBeTruthy();
    expect(screen.getByText('Required verification details are past due.')).toBeTruthy();
  });

  it('starts onboarding on click, prevents double submit, and navigates to Stripe URL', async () => {
    let resolveFetch!: (res: Response) => void;
    fetchMock.mockResolvedValueOnce(json({ data: defaultPayouts })).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const onNavigate = vi.fn();

    renderSeller(
      <StripePayoutsCard locale="en" initialPayouts={defaultPayouts} onNavigate={onNavigate} />,
    );
    const btn = screen.getByRole('button', { name: 'Set up with Stripe' });
    btn.click();
    btn.click();
    const linkCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith('/payouts/stripe/link'),
    );
    expect(linkCalls).toHaveLength(1);
    expect(linkCalls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ locale: 'en' }),
    });
    expect(await screen.findByRole('button', { name: /Opening Stripe/i })).toBeDisabled();

    resolveFetch(
      json({ data: { url: 'https://connect.stripe.com/setup/e/1', kind: 'onboarding' } }),
    );
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith('https://connect.stripe.com/setup/e/1'),
    );
  });

  it('handles ?stripe=return by refreshing status from API and ?stripe=refresh by fetching a new link', async () => {
    window.history.replaceState({}, '', '/en/balance?stripe=return');
    fetchMock.mockResolvedValueOnce(
      json({
        data: {
          ...defaultPayouts,
          status: 'ready',
          accountRef: 'acct_ret',
          detailsSubmitted: true,
          payoutsEnabled: true,
        },
      }),
    );

    const { unmount } = renderSeller(<StripePayoutsCard initialPayouts={defaultPayouts} />);
    expect(await screen.findByText('Ready')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/seller/payouts/stripe?refresh=1', {
      cache: 'no-store',
    });
    unmount();

    fetchMock.mockReset();
    window.history.replaceState({}, '', '/en/balance?stripe=refresh');
    const onNavigate = vi.fn();
    fetchMock.mockResolvedValueOnce(
      json({ data: { url: 'https://connect.stripe.com/setup/e/refreshed', kind: 'onboarding' } }),
    );
    renderSeller(<StripePayoutsCard initialPayouts={defaultPayouts} onNavigate={onNavigate} />);
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith('https://connect.stripe.com/setup/e/refreshed'),
    );
    window.history.replaceState({}, '', '/en/balance');
  });

  it('shows fake-provider message on 409 STRIPE_NOT_ENABLED and localized 422/502 error messages', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ data: defaultPayouts }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: 'STRIPE_COUNTRY_UNSUPPORTED',
              country: 'IN',
              detail: 'Raw API English detail that should not be shown',
              status: 422,
            },
          },
          422,
        ),
      )
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: 'STRIPE_COUNTRY_UNSUPPORTED',
              status: 422,
            },
          },
          422,
        ),
      );
    const { rerender } = renderSeller(
      <StripePayoutsCard locale="en" initialPayouts={defaultPayouts} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Set up with Stripe' }));
    expect(await screen.findByText('Stripe payouts are not available for India yet.')).toBeTruthy();
    expect(screen.queryByText('Raw API English detail that should not be shown')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Set up with Stripe' }));
    expect(
      await screen.findByText(
        'Stripe Express payouts are not available in your registered country.',
      ),
    ).toBeTruthy();

    fetchMock.mockResolvedValueOnce(json({ error: { code: 'PAYMENT_PROVIDER_ERROR' } }, 502));
    fireEvent.click(screen.getByRole('button', { name: 'Set up with Stripe' }));
    expect(
      await screen.findByText('Could not reach Stripe right now. Please try again.'),
    ).toBeTruthy();

    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'STRIPE_NOT_ENABLED', status: 409 } }, 409),
    );
    rerender(<StripePayoutsCard initialPayouts={defaultPayouts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up with Stripe' }));
    expect(
      await screen.findByText('Stripe payouts are turned off in this environment.'),
    ).toBeTruthy();
  });

  it('shows DashboardView payouts setup banner until ready', () => {
    const baseSeller: SellerWithShop = {
      id: '00000000-0000-4000-8000-000000000010',
      accountId: '00000000-0000-4000-8000-000000000001',
      legalName: 'Test Shop',
      type: 'business',
      country: 'US',
      status: 'approved',
      kycStatus: 'verified',
      lastReviewNote: null,
      commissionOverrideBps: null,
      reserveBps: null,
      stripePayouts: defaultPayouts,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T10:00:00.000Z',
      deletedAt: null,
      shop: {
        id: '00000000-0000-4000-8000-000000000020',
        sellerId: '00000000-0000-4000-8000-000000000010',
        slug: 'test-shop',
        displayName: 'Test Shop',
        description: null,
        logoUrl: null,
        bannerUrl: null,
        vacationUntil: null,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:00:00.000Z',
        deletedAt: null,
      },
    };

    const first = renderSeller(<DashboardView seller={baseSeller} locale="en" />);
    expect(
      screen.getByText('Set up payouts with Stripe to get paid when payouts start.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up payouts' })).toHaveAttribute(
      'href',
      '/en/balance',
    );
    first.unmount();

    const ready = renderSeller(
      <DashboardView
        seller={{
          ...baseSeller,
          stripePayouts: {
            ...defaultPayouts,
            status: 'ready',
            accountRef: 'acct_ready',
            detailsSubmitted: true,
            payoutsEnabled: true,
          },
        }}
        locale="en"
      />,
    );
    expect(
      screen.queryByText('Set up payouts with Stripe to get paid when payouts start.'),
    ).toBeNull();
    ready.unmount();

    const { stripePayouts: _omitted, ...sellerWithoutStripe } = baseSeller;
    const fakeRender = renderSeller(<DashboardView seller={sellerWithoutStripe} locale="en" />);
    expect(
      screen.queryByText('Set up payouts with Stripe to get paid when payouts start.'),
    ).toBeNull();
    fakeRender.unmount();

    renderSeller(<DashboardView seller={{ ...baseSeller, country: 'IN' }} locale="en" />);
    expect(
      screen.queryByText('Set up payouts with Stripe to get paid when payouts start.'),
    ).toBeNull();
  });

  it('shows unsupported country message on first paint and hides setup button for IN seller (S5 L-2)', () => {
    renderSeller(<StripePayoutsCard locale="en" country="IN" initialPayouts={defaultPayouts} />);
    expect(screen.getByText('Stripe payouts are not available for India yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set up with Stripe' })).toBeNull();
  });
});
