import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminBuyerDetail,
  AdminBuyerOpenParcel,
  AdminBuyerSummary,
} from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { BuyerDetailView } from './buyer-detail-view';
import { BuyersView } from './buyers-view';

// plan/47 RT4: the wallet card loads on its own (buyer-wallet-card.test.tsx); these tests count
// the page's own requests.
vi.mock('./buyer-wallet-card', () => ({ BuyerWalletCard: () => null }));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const AT = '2026-12-01T08:00:00.000Z';

function summary(n: number, o: Partial<AdminBuyerSummary> = {}): AdminBuyerSummary {
  return {
    id: id(n),
    email: `buyer${n}@shopnetic.test`,
    name: 'Jane Buyer',
    status: 'active',
    joinedAt: AT,
    orderCount: 2,
    lastOrderAt: AT,
    points: 1500,
    sellerName: null,
    ...o,
  };
}

function openParcel(o: Partial<AdminBuyerOpenParcel> = {}): AdminBuyerOpenParcel {
  return {
    id: id(5),
    orderId: id(6),
    orderNumber: 'SN-261201-AAAA1',
    sellerName: 'Apex',
    status: 'pending',
    totalMinor: 2704,
    canCancel: true,
    ...o,
  };
}

function detail(o: Partial<AdminBuyerDetail> = {}): AdminBuyerDetail {
  return {
    ...summary(1),
    taxExempt: null,
    canManageTaxExempt: false,
    emailVerified: true,
    phone: null,
    statusChangedAt: null,
    updatedAt: AT,
    deletionDueAt: null,
    lastSignInAt: AT,
    activeSessions: 1,
    timezone: 'America/Chicago',
    addressCount: 1,
    counts: { reviews: 3, questions: 1, reports: 0, disputes: 0 },
    recentOrders: [
      {
        id: id(6),
        orderNumber: 'SN-261201-AAAA1',
        status: 'placed',
        placedAt: AT,
        grandTotalMinor: 2704,
      },
    ],
    openParcels: [],
    history: [],
    allowedActions: ['suspend'],
    canAnonymize: false,
    anonymizeBlockers: [],
    ...o,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const page = (data: AdminBuyerSummary[], nextCursor: string | null = null) =>
  json({ data, meta: { nextCursor } });
const fail = (code: string, status: number) => json({ error: { code, status } }, status);

// The card has its own tests and its own request (features/messaging).
vi.mock('@/features/messaging/account-restriction-card', () => ({
  AccountRestrictionCard: () => null,
}));

const fetchMock = vi.fn<typeof fetch>();
const url = (n: number): string => String(fetchMock.mock.calls[n]?.[0]);
const lastBody = (): unknown => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('BuyersView (plan/43 BM2)', () => {
  const show = (q = '', status: AdminBuyerSummary['status'] | null = null) =>
    renderAdmin(
      <BuyersView locale="en" buyersPath="/en/x/buyers" initialQ={q} initialStatus={status} />,
    );

  it('lists buyers with status, seller shop, orders and points; the filter is sent', async () => {
    fetchMock.mockResolvedValueOnce(
      page([summary(1, { status: 'suspended', sellerName: 'Apex Sellers', name: null })]),
    );
    show('jane', 'suspended');
    const link = await screen.findByRole('link', { name: /buyer1@shopnetic\.test/ });
    expect(link.getAttribute('href')).toBe(`/en/x/buyers/${id(1)}`);
    expect(within(link).getByText('Suspended')).toBeTruthy();
    expect(within(link).getByText('Also a seller: Apex Sellers')).toBeTruthy();
    expect(within(link).getByText('No name yet')).toBeTruthy();
    expect(within(link).getByText(/2 orders · 1,500 points/)).toBeTruthy();
    expect(url(0)).toContain('q=jane');
    expect(url(0)).toContain('status=suspended');
  });

  it('searches after typing stops, once', async () => {
    fetchMock.mockResolvedValue(page([summary(1)]));
    show();
    await screen.findByRole('link', { name: /buyer1/ });
    const box = screen.getByRole('searchbox', { name: 'Search buyers' });
    fireEvent.change(box, { target: { value: 'ja' } });
    fireEvent.change(box, { target: { value: 'SN-26' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(url(1)).toContain('q=SN-26');
  });

  it('error with retry, empty search text, more pages without repeats', async () => {
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    show('nobody');
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(page([]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No buyers match this search.')).toBeTruthy();
    cleanup();
    fetchMock.mockResolvedValueOnce(page([summary(1)], id(1)));
    show();
    const more = await screen.findByRole('button', { name: 'Load more' });
    fetchMock.mockResolvedValueOnce(page([summary(1), summary(2)]));
    fireEvent.click(more);
    expect(await screen.findByRole('link', { name: /buyer2/ })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /buyer1/ })).toHaveLength(1);
  });

  it('offline: a distinct message', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    show();
    expect(
      (await screen.findAllByText("You're offline. Check your connection and try again.")).length,
    ).toBeGreaterThan(0);
  });
});

describe('BuyerDetailView (plan/43 BM2)', () => {
  const show = (first: Response, ordersPath: string | null = '/en/x/orders') => {
    fetchMock.mockResolvedValueOnce(first);
    renderAdmin(
      <BuyerDetailView
        locale="en"
        buyerId={id(1)}
        buyersPath="/en/x/buyers"
        ordersPath={ordersPath}
        pointsPath={ordersPath ? '/en/x/points' : null}
      />,
    );
  };

  it('shows profile, activity, orders and only the allowed actions', async () => {
    show(json({ data: detail({ allowedActions: ['suspend', 'ban'] }) }));
    expect(await screen.findByRole('heading', { name: 'buyer1@shopnetic.test' })).toBeTruthy();
    expect(screen.getByText('America/Chicago')).toBeTruthy();
    expect(screen.getByText('1 device')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'SN-261201-AAAA1' }).getAttribute('href')).toBe(
      `/en/x/orders/${id(6)}`,
    );
    expect(screen.getByRole('button', { name: 'Suspend' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ban' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reinstate' })).toBeNull();
  });

  it('Service Admin: order numbers are plain text, no points link', async () => {
    show(json({ data: detail() }), null);
    await screen.findByRole('heading', { name: 'buyer1@shopnetic.test' });
    expect(screen.queryByRole('link', { name: 'SN-261201-AAAA1' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open in Buyer points' })).toBeNull();
  });

  it('suspend: reason required, no parcel box without open parcels, one request, result shown', async () => {
    show(json({ data: detail() }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByTestId('open-parcels')).toBeNull();
    expect(dialog.getByText(/signed out on every device/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Suspend buyer' }));
    expect(dialog.getByText('Enter a reason (at least 3 characters).')).toBeTruthy();
    const [reason, note] = dialog.getAllByRole('textbox');
    fireEvent.change(reason!, { target: { value: '  Chargeback fraud  ' } });
    fireEvent.change(note!, { target: { value: ' Please call us ' } });
    fetchMock.mockResolvedValueOnce(
      json({
        data: detail({
          status: 'suspended',
          allowedActions: ['reinstate'],
          activeSessions: 0,
          history: [
            {
              action: 'suspend',
              from: 'active',
              to: 'suspended',
              reason: 'Chargeback fraud',
              noteToBuyer: 'Please call us',
              cancelledParcels: 0,
              staffEmail: 'admin@shopnetic.test',
              at: AT,
            },
          ],
        }),
      }),
    );
    const submit = dialog.getByRole('button', { name: 'Suspend buyer' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText('Suspended by admin@shopnetic.test')).toBeTruthy();
    expect(screen.getByText('Reason: Chargeback fraud')).toBeTruthy();
    expect(screen.getByText('Note to the buyer: Please call us')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reinstate' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(url(1)).toContain(`/buyers/${id(1)}/status`);
    expect(lastBody()).toEqual({
      action: 'suspend',
      reason: 'Chargeback fraud',
      noteToBuyer: 'Please call us',
      cancelOpenParcels: false,
      expectedUpdatedAt: AT,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('with open parcels: lists them, the box cancels only the ones not picked up (BM-D2)', async () => {
    show(
      json({
        data: detail({
          openParcels: [
            openParcel(),
            openParcel({ id: id(7), sellerName: 'Nordic', status: 'picked_up', canCancel: false }),
          ],
        }),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    const dialog = within(await screen.findByRole('dialog'));
    const box = dialog.getByTestId('open-parcels');
    expect(within(box).getByText(/Apex/)).toBeTruthy();
    expect(within(box).getByText(/Nordic/)).toBeTruthy();
    expect(dialog.getByText('Parcels already on the way will still be delivered.')).toBeTruthy();
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.change(dialog.getAllByRole('textbox')[0]!, { target: { value: 'Fraud' } });
    fetchMock.mockResolvedValueOnce(json({ data: detail({ status: 'suspended' }) }));
    fireEvent.click(dialog.getByRole('button', { name: 'Suspend buyer' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastBody()).toMatchObject({ cancelOpenParcels: true });
    expect(lastBody()).not.toHaveProperty('noteToBuyer');
  });

  it('shows 10 open parcels, then all on request', async () => {
    const many = Array.from({ length: 12 }, (_, n) =>
      openParcel({
        id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
        sellerName: `Shop ${n}`,
      }),
    );
    show(json({ data: detail({ openParcels: many }) }));
    expect(await screen.findByText('Shop 9')).toBeTruthy();
    expect(screen.queryByText('Shop 10')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12 parcels' }));
    expect(screen.getByText('Shop 11')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all 12 parcels' })).toBeNull();
  });

  it('a seller account: the dialog says only buying stops', async () => {
    show(json({ data: detail({ sellerName: 'Apex Sellers' }) }));
    expect(await screen.findByText(/also owns the shop Apex Sellers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/stops buying only/)).toBeTruthy();
    expect(dialog.queryByText(/signed out on every device/)).toBeNull();
  });

  it('changed meanwhile: the dialog closes and the newest state is shown', async () => {
    show(json({ data: detail() }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getAllByRole('textbox')[0]!, { target: { value: 'Fraud' } });
    fetchMock
      .mockResolvedValueOnce(fail('CONFLICT', 409))
      .mockResolvedValueOnce(json({ data: detail({ status: 'banned', allowedActions: [] }) }));
    fireEvent.click(dialog.getByRole('button', { name: 'Suspend buyer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Banned')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });

  it('a failure that can be tried again stays in the dialog', async () => {
    show(json({ data: detail() }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getAllByRole('textbox')[0]!, { target: { value: 'Fraud' } });
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: 'Suspend buyer' }));
    });
    expect(await dialog.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('an unknown buyer says so without a retry', async () => {
    show(fail('BUYER_NOT_FOUND', 404));
    expect(await screen.findByText('This buyer does not exist.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('Anonymize (plan/43 BM3)', () => {
  const show = (first: Response) => {
    fetchMock.mockResolvedValueOnce(first);
    renderAdmin(
      <BuyerDetailView
        locale="en"
        buyerId={id(1)}
        buyersPath="/en/x/buyers"
        ordersPath="/en/x/orders"
        pointsPath="/en/x/points"
      />,
    );
  };
  const anonymized = detail({
    email: `deleted-${id(1)}@anonymized.invalid`,
    status: 'anonymized',
    name: null,
    points: 0,
    allowedActions: [],
    history: [
      {
        action: 'anonymize',
        from: 'active',
        to: 'anonymized',
        reason: 'GDPR request',
        noteToBuyer: null,
        cancelledParcels: 0,
        staffEmail: 'super@shopnetic.test',
        at: AT,
      },
    ],
  });

  it('only shown when allowed', async () => {
    show(json({ data: detail() }));
    await screen.findByRole('heading', { name: 'buyer1@shopnetic.test' });
    expect(screen.queryByRole('button', { name: 'Anonymize' })).toBeNull();
  });

  it('needs a reason and the typed email; sends one request; shows the result', async () => {
    show(json({ data: detail({ canAnonymize: true }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Anonymize' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/cannot be undone/)).toBeTruthy();
    expect(dialog.getByText('1,500 points expire.')).toBeTruthy();
    const submit = dialog.getByRole('button', { name: 'Anonymize buyer' });
    fireEvent.click(submit);
    expect(dialog.getByText('Enter a reason (at least 3 characters).')).toBeTruthy();
    expect(dialog.getByText('The email does not match.')).toBeTruthy();
    fireEvent.change(dialog.getByRole('textbox', { name: /Reason/ }), {
      target: { value: ' GDPR request ' },
    });
    const email = dialog.getByRole('textbox', { name: 'Type buyer1@shopnetic.test to confirm' });
    fireEvent.change(email, { target: { value: 'buyer1@shopnetic.tes' } });
    fireEvent.click(submit);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.change(email, { target: { value: ' BUYER1@shopnetic.test ' } });
    fetchMock.mockResolvedValueOnce(json({ data: anonymized }));
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText('Anonymized by super@shopnetic.test')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(url(1)).toContain(`/buyers/${id(1)}/anonymize`);
    expect(lastBody()).toEqual({
      reason: 'GDPR request',
      confirmEmail: 'BUYER1@shopnetic.test',
      expectedUpdatedAt: AT,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Anonymize' })).toBeNull();
  });

  it('blocked: says why, no fields, the button is off', async () => {
    show(
      json({
        data: detail({ canAnonymize: true, anonymizeBlockers: ['open_parcels', 'owns_seller'] }),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Anonymize' }));
    const dialog = within(await screen.findByRole('dialog'));
    const box = within(dialog.getByTestId('anonymize-blockers'));
    expect(box.getByText(/Some parcels are not finished/)).toBeTruthy();
    expect(box.getByText(/Close the seller first/)).toBeTruthy();
    expect(dialog.queryAllByRole('textbox')).toHaveLength(0);
    expect(dialog.getByRole('button', { name: 'Anonymize buyer' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('blocked meanwhile on the server: reloads and shows why, the dialog stays', async () => {
    show(json({ data: detail({ canAnonymize: true }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Anonymize' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Reason/ }), {
      target: { value: 'GDPR request' },
    });
    fireEvent.change(dialog.getByRole('textbox', { name: /to confirm/ }), {
      target: { value: 'buyer1@shopnetic.test' },
    });
    fetchMock
      .mockResolvedValueOnce(fail('BUYER_ANONYMIZE_BLOCKED', 409))
      .mockResolvedValueOnce(
        json({ data: detail({ canAnonymize: true, anonymizeBlockers: ['open_disputes'] }) }),
      );
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: 'Anonymize buyer' }));
    });
    expect(await dialog.findByText(/A dispute is still open/)).toBeTruthy();
    expect(dialog.getByText(/Something now blocks anonymizing/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('Self-serve deletion on the buyer page (plan/43 BM3b)', () => {
  it('shows the deletion date and who did what', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        data: detail({
          status: 'deletion_scheduled',
          deletionDueAt: '2026-12-09T08:00:00.000Z',
          allowedActions: [],
          history: [
            {
              action: 'anonymize',
              from: 'deletion_scheduled',
              to: 'anonymized',
              reason: 'Self-serve deletion after the cool-off',
              noteToBuyer: null,
              cancelledParcels: 0,
              staffEmail: null,
              at: AT,
            },
            {
              action: 'deletion_requested',
              from: 'active',
              to: 'deletion_scheduled',
              reason: null,
              noteToBuyer: null,
              cancelledParcels: 0,
              staffEmail: 'buyer1@shopnetic.test',
              at: AT,
            },
          ],
        }),
      }),
    );
    renderAdmin(
      <BuyerDetailView
        locale="en"
        buyerId={id(1)}
        buyersPath="/en/x/buyers"
        ordersPath="/en/x/orders"
        pointsPath="/en/x/points"
      />,
    );
    expect(await screen.findByText('Deletion scheduled')).toBeTruthy();
    expect(screen.getByText('Deleted on')).toBeTruthy();
    expect(screen.getByText(/Signing in and keeping the account cancels it/)).toBeTruthy();
    expect(screen.getByText('Deletion requested by the buyer')).toBeTruthy();
    expect(screen.getByText('Anonymized automatically after the cool-off')).toBeTruthy();
  });
});

describe('Tax exempt on the buyer page (plan/33 TX-T18)', () => {
  const show = (first: Response) => {
    fetchMock.mockResolvedValueOnce(first);
    renderAdmin(
      <BuyerDetailView
        locale="en"
        buyerId={id(1)}
        buyersPath="/en/x/buyers"
        ordersPath="/en/x/orders"
        pointsPath="/en/x/points"
      />,
    );
  };
  const exempt = {
    reason: 'Resale certificate R-1',
    until: null,
    setAt: AT,
    setByEmail: 'admin@shopnetic.test',
    active: true,
  };

  it('without buyer:tax: shows the state but no buttons', async () => {
    show(json({ data: detail({ taxExempt: exempt }) }));
    const card = within(await screen.findByTestId('tax-exempt-card'));
    expect(card.getByText('Tax exempt')).toBeTruthy();
    expect(card.getByText('Resale certificate R-1')).toBeTruthy();
    expect(card.getByText('No end date')).toBeTruthy();
    expect(card.queryByRole('button')).toBeNull();
  });

  it('mark: reason needed, a past end date refused, one request, result shown', async () => {
    show(json({ data: detail({ canManageTaxExempt: true }) }));
    const card = within(await screen.findByTestId('tax-exempt-card'));
    expect(card.getByText(/Not tax exempt/)).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Mark tax exempt' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText('Write at least 3 characters.')).toBeTruthy();
    fireEvent.change(dialog.getByRole('textbox'), {
      target: { value: ' Resale certificate R-1 ' },
    });
    fireEvent.change(dialog.getByLabelText('Exempt until'), { target: { value: '2000-01-01' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText('The end date cannot be before today.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(dialog.getByLabelText('Exempt until'), { target: { value: '2099-12-31' } });
    fetchMock.mockResolvedValueOnce(
      json({
        data: detail({
          canManageTaxExempt: true,
          taxExempt: { ...exempt, until: '2099-12-31' },
        }),
      }),
    );
    const save = dialog.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(url(1)).toContain(`/buyers/${id(1)}/tax-exempt`);
    expect(lastBody()).toEqual({
      reason: 'Resale certificate R-1',
      until: '2099-12-31',
      expectedUpdatedAt: AT,
    });
    expect(card.getByText('2099-12-31')).toBeTruthy();
    expect(card.getByRole('button', { name: 'Remove exemption' })).toBeTruthy();
  });

  it('remove: one request; an ended exemption is labelled', async () => {
    show(
      json({
        data: detail({
          canManageTaxExempt: true,
          taxExempt: { ...exempt, until: '2020-01-31', active: false },
        }),
      }),
    );
    const card = within(await screen.findByTestId('tax-exempt-card'));
    expect(card.getByText('Exemption ended')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json({ data: detail({ canManageTaxExempt: true }) }));
    fireEvent.click(card.getByRole('button', { name: 'Remove exemption' }));
    expect(await card.findByText(/Not tax exempt/)).toBeTruthy();
    expect(url(1)).toContain(`/buyers/${id(1)}/tax-exempt/remove`);
    expect(lastBody()).toEqual({ expectedUpdatedAt: AT });
  });

  it('changed meanwhile: the dialog closes and the page reloads; other failures stay in it', async () => {
    show(json({ data: detail({ canManageTaxExempt: true }) }));
    const card = within(await screen.findByTestId('tax-exempt-card'));
    fireEvent.click(card.getByRole('button', { name: 'Mark tax exempt' }));
    let dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Nonprofit' } });
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    });
    expect(await dialog.findByText('Something went wrong. Please try again.')).toBeTruthy();

    fetchMock
      .mockResolvedValueOnce(fail('CONFLICT', 409))
      .mockResolvedValueOnce(
        json({ data: detail({ canManageTaxExempt: true, taxExempt: exempt }) }),
      );
    dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await card.findByText('Resale certificate R-1')).toBeTruthy();
  });
});
