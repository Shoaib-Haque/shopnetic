// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import payoutsMessages from '../../../messages/en/payouts.json';
import { PayoutsView } from './payouts-view';
import { SELLER_ID, json, transferPayout } from './test-fixtures';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/en/x/payments/payouts',
}));

const overview = (over: { paused?: boolean; pause?: boolean } = {}) => ({
  control: over.paused
    ? {
        paused: true,
        pausedReason: 'Bank holiday',
        pausedByName: 'super@shopnetic.test',
        pausedAt: '2026-12-07T05:00:00.000Z',
        updatedAt: '2026-12-07T05:00:00.000Z',
      }
    : { paused: false, pausedReason: null, pausedByName: null, pausedAt: null, updatedAt: null },
  can: { manage: true, pause: over.pause ?? false },
  nextRunAt: '2026-12-14T03:00:00.000Z',
});

const run = {
  week: '2026-11-30',
  status: 'done',
  startedAt: '2026-12-07T04:30:00.000Z',
  finishedAt: '2026-12-07T04:31:00.000Z',
  sellersPaid: 1,
  totalMinor: 18894,
  skipped: 1,
  failed: 1,
  errorCode: null,
};

/** Answers by URL so the order of parallel requests does not matter. */
function route(handlers: Record<string, () => Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = Object.keys(handlers).find((k) => {
      const [m, path] = k.split(' ');
      return m === method && path !== undefined && url.includes(path);
    });
    if (!key) throw new Error(`unexpected ${method} ${url}`);
    return handlers[key]!();
  });
}

function renderView(initialSellerId: string | null = null) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={payoutsMessages}>
      <PayoutsView locale="en" initialSellerId={initialSellerId} />
    </NextIntlClientProvider>,
  );
}

describe('PayoutsView (plan/45 P3, C1 and C3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    replace.mockClear();
  });
  afterEach(() => cleanup());

  it('Admin: no pause switch; a run opens with payouts and skip reasons in words; Retry failed sends once', async () => {
    let retries = 0;
    let lists = 0;
    route({
      'GET /overview': () => json({ data: overview() }),
      'GET /runs?': () => {
        lists += 1;
        return json({ data: [run], meta: { requestId: 'r', nextCursor: null } });
      },
      'GET /runs/2026-11-30': () =>
        json({
          data: {
            run,
            payouts: [
              {
                ...transferPayout,
                id: '00000000-0000-4000-8000-000000000102',
                status: 'failed',
                stripeTransferRef: null,
                stripeDashboardUrl: null,
                failureCode: 'platform_balance_low',
              },
            ],
            skippedSellers: [
              {
                sellerId: SELLER_ID,
                sellerName: 'Apex Sellers',
                payableMinor: 2500,
                reasons: ['seller_held', 'terms_not_accepted'],
              },
            ],
          },
        }),
      'POST /runs/2026-11-30/retry': () => {
        retries += 1;
        return json({ data: { open: 1 } }, 202);
      },
    });
    renderView();
    expect(await screen.findByText('Week of 2026-11-30')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause all payouts' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('Platform Stripe balance too low')).toBeTruthy();
    expect(screen.getByText('Payouts on hold for this seller')).toBeTruthy();
    expect(screen.getByText('Payout terms not accepted')).toBeTruthy();

    const retry = screen.getByRole('button', { name: 'Retry failed' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(retries).toBe(1));
    // The run's own row is updated; the list behind the window is not read again (RV-40).
    await screen.findByText('Platform Stripe balance too low');
    expect(lists).toBe(1);
  });

  it('Super Admin, paused: banner with who and why; Resume needs a reason', async () => {
    let body: unknown = null;
    route({
      'GET /overview': () => json({ data: overview({ paused: true, pause: true }) }),
      'GET /runs?': () => json({ data: [], meta: { requestId: 'r', nextCursor: null } }),
      'POST /resume': () => json({ data: overview({ pause: true }) }),
    });
    const fetchSpy = vi.mocked(globalThis.fetch);
    renderView();
    expect(await screen.findByText('All payouts are paused')).toBeTruthy();
    expect(screen.getByText(/super@shopnetic.test.*Reason: Bank holiday/)).toBeTruthy();
    expect(screen.getByText(/The first one runs on Monday/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Resume payouts' }));
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Resume payouts',
    });
    fireEvent.click(confirm);
    expect(await screen.findByText('Enter a reason (at least 3 characters).')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Holiday over' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText('All payouts are paused')).toBeNull());
    const call = fetchSpy.mock.calls.find(([u]) => String(u).includes('/resume'));
    body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ reason: 'Holiday over', expectedUpdatedAt: '2026-12-07T05:00:00.000Z' });
  });

  it('?seller= opens the Payouts tab filtered to that seller; clearing it drops the filter', async () => {
    const spy = route({
      'GET /overview': () => json({ data: overview() }),
      'GET /list?': () =>
        json({ data: [transferPayout], meta: { requestId: 'r', nextCursor: null } }),
    });
    renderView(SELLER_ID);
    expect(await screen.findByText('Seller: Apex Sellers')).toBeTruthy();
    expect(spy.mock.calls.some(([u]) => String(u).includes(`sellerId=${SELLER_ID}`))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show all sellers' }));
    expect(replace).toHaveBeenCalledWith('/en/x/payments/payouts');
    await waitFor(() => expect(screen.queryByText('Seller: Apex Sellers')).toBeNull());
  });

  it('a 500 on the runs list shows a localized error with Try again', async () => {
    let fail = true;
    route({
      'GET /overview': () => json({ data: overview() }),
      'GET /runs?': () =>
        fail
          ? json({ error: { code: 'INTERNAL', message: 'x', status: 500 } }, 500)
          : json({ data: [run], meta: { requestId: 'r', nextCursor: null } }),
    });
    renderView();
    expect(await screen.findByText('Could not load payouts. Try again.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Week of 2026-11-30')).toBeTruthy();
  });
});
