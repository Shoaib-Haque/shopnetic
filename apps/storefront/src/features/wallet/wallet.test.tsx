import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';
import { CashoutForm, dollarsToMinor } from './cashout-form';
import { WalletView } from './wallet-view';

const replace = vi.fn();
// Stable like Next's router: a new object per render would re-run the load effect forever.
const router = { replace, refresh: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const session = { status: 'user' as 'user' | 'anon' | 'loading' };
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session }));
const saved = vi.fn();
vi.mock('@shopnetic/ui', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@shopnetic/ui')>();
  return { ...mod, notify: { ...mod.notify, saved: (m: string) => saved(m) } };
});

const apiError = (code: string, status: number) =>
  json({ error: { type: 'about:blank', title: code, status, code, requestId: 'r-1' } }, status);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn<typeof fetch>();
const bodyOf = (n: number): unknown => JSON.parse(String(fetchMock.mock.calls[n]?.[1]?.body));
const T0 = '2026-12-01T10:00:00.000Z';
const ID = '01a2725f-622c-7f72-ae37-85b3dfefc775';
const money = (m: number) => `$${(m / 100).toFixed(2)}`;
const view = (balanceMinor: number, cashout: unknown = null) => ({
  data: { balanceMinor, minCashoutMinor: 100, cashout },
});
const entry = (id: string, kind: string, amountMinor: number, extra: object = {}) => ({
  id,
  kind,
  amountMinor,
  createdAt: T0,
  orderNumber: null,
  returnNumber: null,
  cashoutId: null,
  ...extra,
});
const setOnline = (on: boolean) =>
  Object.defineProperty(window.navigator, 'onLine', { value: on, configurable: true });

beforeEach(() => {
  fetchMock.mockReset();
  replace.mockReset();
  saved.mockReset();
  session.status = 'user';
  setOnline(true);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setOnline(true);
});

const wrap = (ui: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={commonMessages} timeZone="UTC">
    {ui}
  </NextIntlClientProvider>
);

describe('dollarsToMinor', () => {
  it('reads dollars with up to two decimals, nothing else', () => {
    expect(dollarsToMinor('12.5')).toBe(1250);
    expect(dollarsToMinor(' 1.05 ')).toBe(105);
    expect(dollarsToMinor('3')).toBe(300);
    for (const bad of ['', '1.234', '-1', '1e3', '$5', '1,00'])
      expect(dollarsToMinor(bad)).toBe(null);
  });
});

describe('CashoutForm (plan/47 RT4)', () => {
  const form = (balanceMinor = 2500, onRequested = vi.fn()) =>
    render(
      wrap(
        <CashoutForm
          balanceMinor={balanceMinor}
          minMinor={100}
          money={money}
          onRequested={onRequested}
        />,
      ),
    );

  it('below $1.00 there is no form', () => {
    form(99);
    expect(screen.getByTestId('cashout-too-low').textContent).toBe('You can cash out from $1.00.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('whole balance sends an empty body; a double click sends once', async () => {
    const onRequested = vi.fn();
    let resolve: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    form(2500, onRequested);
    const button = screen.getByRole('button', { name: 'Ask to cash out' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('button', { name: /Sending/ })).toBeTruthy());
    await act(async () => {
      resolve(
        json(
          view(2500, {
            id: ID,
            amountMinor: 2500,
            status: 'requested',
            paidAt: null,
            cancelReason: null,
            createdAt: T0,
            updatedAt: T0,
          }),
          201,
        ),
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(0)).toEqual({});
    expect(saved).toHaveBeenCalledWith('Cash-out requested. We will email you.');
    expect(onRequested).toHaveBeenCalledTimes(1);
  });

  it('another amount: format, at least $1.00, at most the balance; then sends minor units', async () => {
    form(2500);
    fireEvent.click(screen.getByLabelText('Another amount'));
    const input = screen.getByLabelText('Amount in dollars');
    const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Ask to cash out' }));
    for (const [value, msg] of [
      ['12.345', 'Enter an amount like 12.50.'],
      ['0.99', 'The smallest cash-out is $1.00.'],
      ['25.01', 'That is more than your balance of $25.00.'],
    ] as const) {
      fireEvent.change(input, { target: { value } });
      submit();
      expect(await screen.findByText(msg)).toBeTruthy();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(json(view(2500), 201));
    fireEvent.change(input, { target: { value: '12.5' } });
    await act(async () => submit());
    expect(bodyOf(0)).toEqual({ amountMinor: 1250 });
  });

  it('server answers map to their own words', async () => {
    form(2500);
    const cases: Array<[Response, string]> = [
      [apiError('WALLET_CASHOUT_OPEN', 409), 'You already have an open cash-out request.'],
      [apiError('RATE_LIMITED', 429), 'Too many tries. Wait a minute and try again.'],
      [apiError('INTERNAL', 500), 'Something went wrong on our side. Please try again.'],
      [
        new Response('not json', { status: 502 }),
        'Something went wrong on our side. Please try again.',
      ],
    ];
    for (const [res, msg] of cases) {
      fetchMock.mockResolvedValueOnce(res);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Ask to cash out' }));
      });
      expect(screen.getByRole('alert').textContent).toBe(msg);
    }
  });

  it('offline: no request, connection words', async () => {
    form(2500);
    setOnline(false);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Ask to cash out' }));
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('You are offline. Reconnect and try again.');
  });
});

describe('WalletView (plan/47 RT4)', () => {
  const page = () => render(wrap(<WalletView locale="en" />));
  const answer = (summary: unknown, entries: unknown[], nextCursor: string | null = null) => {
    fetchMock.mockImplementation(async (url) =>
      String(url).startsWith('/api/wallet/entries')
        ? json({ data: entries, meta: { nextCursor } })
        : json(summary),
    );
  };

  it('balance, entries with links, signs; an open request hides the form', async () => {
    answer(
      view(1500, {
        id: ID,
        amountMinor: 1500,
        status: 'requested',
        paidAt: null,
        cancelReason: null,
        createdAt: T0,
        updatedAt: T0,
      }),
      [
        entry('01a2725f-622c-7f72-ae37-85b3dfefc771', 'credit_refund', 2000, {
          returnNumber: 'R-1001',
        }),
        entry('01a2725f-622c-7f72-ae37-85b3dfefc772', 'spend', -500, { orderNumber: 'SN-77' }),
      ],
    );
    page();
    expect((await screen.findByTestId('wallet-balance')).textContent).toBe('$15.00');
    expect(screen.getByTestId('cashout-status').textContent).toBe(
      'You asked to cash out $15.00 on Dec 1, 2026. We will email you to arrange it.',
    );
    expect(screen.queryByRole('button', { name: 'Ask to cash out' })).toBeNull();
    expect(screen.getByText('+$20.00')).toBeTruthy();
    expect(screen.getByText('−$5.00')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Return R-1001' }).getAttribute('href')).toBe(
      '/en/account/returns/R-1001',
    );
    expect(screen.getByRole('link', { name: 'Order SN-77' }).getAttribute('href')).toBe(
      '/en/account/orders/SN-77',
    );
  });

  it('empty wallet: empty history and the "from $1.00" line', async () => {
    answer(view(0), []);
    page();
    expect(await screen.findByText('No wallet activity yet.')).toBeTruthy();
    expect(screen.getByTestId('cashout-too-low')).toBeTruthy();
  });

  it('a cancelled request shows the reason; the form is back', async () => {
    answer(
      view(800, {
        id: ID,
        amountMinor: 800,
        status: 'cancelled',
        paidAt: null,
        cancelReason: 'No answer',
        createdAt: T0,
        updatedAt: T0,
      }),
      [],
    );
    page();
    expect((await screen.findByTestId('cashout-status')).textContent).toContain(
      'cancelled: No answer',
    );
    expect(screen.getByRole('button', { name: 'Ask to cash out' })).toBeTruthy();
  });

  it('load more appends and hides the button at the end', async () => {
    answer(view(100), [entry('01a2725f-622c-7f72-ae37-85b3dfefc771', 'spend', -100)], ID);
    page();
    await screen.findByText('Load more');
    fetchMock.mockResolvedValueOnce(
      json({
        data: [entry('01a2725f-622c-7f72-ae37-85b3dfefc779', 'cashout', -300)],
        meta: { nextCursor: null },
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    });
    expect(screen.getByText('Cashed out')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('a failed load shows retry', async () => {
    fetchMock.mockImplementation(async () => apiError('INTERNAL', 500));
    page();
    expect((await screen.findByRole('alert')).textContent).toContain(
      "We couldn't load your wallet.",
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('signed out (401) goes to login', async () => {
    fetchMock.mockImplementation(async () => json({}, 401));
    page();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/en/login?next=%2Fen%2Faccount%2Fwallet'),
    );
  });

  it('offline: connection words, no request', async () => {
    setOnline(false);
    page();
    expect((await screen.findByRole('alert')).textContent).toContain('You are offline');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
