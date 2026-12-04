// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { notify } from '@shopnetic/ui';
import reconciliationMessages from '../../../messages/en/reconciliation.json';
import { ReconciliationView } from './reconciliation-view';

let mockTarget: string | null = null;

vi.mock('next/navigation', () => ({
  useSearchParams: () => ({
    get: (key: string) => (key === 'target' ? mockTarget : null),
  }),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const openIssue = {
  id: '00000000-0000-4000-8000-000000000010',
  kind: 'missing_here',
  providerRef: 're_stripe_only',
  ourRef: null,
  expectedMinor: null,
  actualMinor: 1250,
  currency: 'USD',
  day: '2026-12-02',
  detectedAt: '2026-12-03T02:30:00.000Z',
  resolvedAt: null,
  resolvedByAccountId: null,
  resolvedByName: null,
  note: null,
  updatedAt: '2026-12-03T02:30:00.000Z',
  orderId: null,
  orderNumber: null,
  subOrderId: null,
  stripeDashboardUrl: 'https://dashboard.stripe.com/test/refunds/re_stripe_only',
};

describe('ReconciliationView (S5)', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    mockTarget = null;
  });

  it('renders open issues, switches tabs, validates note, prevents double submit, and resolves locally', async () => {
    let resolvePost!: (res: Response) => void;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        json({ data: [openIssue], meta: { requestId: 'r1', nextCursor: null } }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePost = resolve;
          }),
      );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reconciliationMessages}>
        <ReconciliationView locale="en" root="/en/x7f2k9t3m1qp" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('Only at Stripe')).toBeTruthy();
    expect(screen.getByText('$12.50')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }));
    const confirmBtn = screen.getByRole('button', { name: 'Mark resolved' });
    // Too short note -> validation error
    fireEvent.change(screen.getByLabelText('Resolution note'), { target: { value: 'ab' } });
    fireEvent.click(confirmBtn);
    expect(screen.getByText('Enter at least 3 characters.')).toBeTruthy();

    // Valid note + two synchronous clicks -> single POST
    fireEvent.change(screen.getByLabelText('Resolution note'), {
      target: { value: 'Verified refund in Stripe dashboard' },
    });
    confirmBtn.click();
    confirmBtn.click();

    const postCalls = fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(postCalls).toHaveLength(1);
    expect(await screen.findByText('Saving…')).toBeTruthy();
    expect(confirmBtn).toBeDisabled();

    resolvePost(
      json({
        data: {
          ...openIssue,
          resolvedAt: '2026-12-03T03:00:00.000Z',
          resolvedByName: 'admin@shopnetic.test',
          note: 'Verified refund in Stripe dashboard',
          updatedAt: '2026-12-03T03:00:00.000Z',
        },
        meta: { requestId: 'r2' },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('No open issues.')).toBeTruthy();
    });
  });

  it('pins ?target= issue at the top and handles 403, 500, and offline copy', async () => {
    const pinnedIssue = {
      ...openIssue,
      id: '00000000-0000-4000-8000-000000000099',
      kind: 'amount_mismatch',
      providerRef: 'ch_target',
      ourRef: '00000000-0000-4000-8000-000000000077',
      ourRefKind: 'capture' as const,
      expectedMinor: 2000,
      actualMinor: 1900,
      stripeDashboardUrl: 'https://dashboard.stripe.com/test/payments/ch_target',
    };
    mockTarget = pinnedIssue.id;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/reconciliation-issues/${pinnedIssue.id}`)) {
        return json({ data: pinnedIssue, meta: { requestId: 't1' } });
      }
      return json({ data: [openIssue], meta: { requestId: 'l1', nextCursor: null } });
    });

    const { unmount } = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reconciliationMessages}>
        <ReconciliationView locale="en" root="/en/x7f2k9t3m1qp" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('Amount differs')).toBeTruthy();
    expect(screen.getByText('Capture id:')).toBeTruthy();
    expect(screen.getByText('00000000-0000-4000-8000-000000000077')).toBeTruthy();
    expect(screen.getByText('Only at Stripe')).toBeTruthy();
    unmount();

    mockTarget = null;
    fetchSpy.mockResolvedValueOnce(json({ error: { code: 'FORBIDDEN' } }, 403));
    const forb = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reconciliationMessages}>
        <ReconciliationView locale="en" root="/en/x7f2k9t3m1qp" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('You may not manage reconciliation.')).toBeTruthy();
    forb.unmount();

    fetchSpy.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    const err500 = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reconciliationMessages}>
        <ReconciliationView locale="en" root="/en/x7f2k9t3m1qp" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Could not load reconciliation issues.')).toBeTruthy();
    err500.unmount();

    const notifyErr = vi.spyOn(notify, 'error');
    const onlineGetter = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reconciliationMessages}>
        <ReconciliationView locale="en" root="/en/x7f2k9t3m1qp" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('You are offline. Reconnect and try again.')).toBeTruthy();
    onlineGetter.mockRestore();
    notifyErr.mockRestore();
  });
});
