import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  FRAUD_SETTINGS,
  FRAUD_SETTING_KEYS,
  type AdminFraudCheckDetail,
  type AdminFraudSetting,
} from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { emitStaffAlert } from '@/lib/staff-alert-event';
import { renderAdmin } from '@/test/render';
import {
  approveCheck,
  cancelCheck,
  getCheck,
  getFraudSettings,
  getSalesJumps,
  listChecks,
  setFraudSetting,
} from './api';
import { LimitsView } from './limits-view';
import { OrderChecksView } from './order-checks-view';

vi.mock('./api', () => ({
  listChecks: vi.fn(),
  getCheck: vi.fn(),
  approveCheck: vi.fn(),
  cancelCheck: vi.fn(),
  getFraudSettings: vi.fn(),
  getSalesJumps: vi.fn(),
  setFraudSetting: vi.fn(),
}));
const { query } = vi.hoisted(() => ({ query: { value: '' } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query.value),
  usePathname: () => '/en/x/order-checks',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const ID = '01a22c12-0000-7000-8000-000000000001';
const AT = '2026-12-29T10:00:00.000Z';
const check = (over: Partial<AdminFraudCheckDetail> = {}): AdminFraudCheckDetail => ({
  orderId: ID,
  orderNumber: 'SN-1',
  buyerId: '01a22c12-0000-7000-8000-000000000002',
  buyerEmail: 'mina@test.local',
  totalMinor: 90_000,
  currency: 'USD',
  paymentMethodType: 'card',
  state: 'held',
  wouldHold: true,
  signs: [
    { code: 'first_order', value: null, limit: null },
    { code: 'new_buyer_high_value', value: 90_000, limit: 50_000 },
  ],
  createdAt: AT,
  deadlineAt: '2026-12-31T10:00:00.000Z',
  cardHoldEndsAt: '2027-01-03T10:00:00.000Z',
  decidedAt: null,
  decidedByName: null,
  note: null,
  buyer: { since: AT, status: 'active', orders: 1, deliveredOrders: 0 },
  parts: [
    {
      id: ID,
      sellerName: 'Shop A',
      kind: 'physical',
      status: 'pending',
      items: [{ title: 'Laptop', qty: 1 }],
    },
  ],
  cardTries: [{ at: AT, result: 'declined', declineCode: 'card_declined' }],
  ...over,
});
const decided = check({ state: 'approved', decidedAt: AT, decidedByName: 'ann@test.local' });
const page = (items = [check()], waiting = 1) => ({ items, nextCursor: null, waiting });

const show = (over: Partial<Parameters<typeof OrderChecksView>[0]> = {}) =>
  renderAdmin(
    <OrderChecksView
      locale="en"
      basePath="x"
      canSuspend
      canManage={false}
      canOpenOrder={false}
      {...over}
    />,
  );
const openModal = async (): Promise<HTMLElement> => {
  fireEvent.click(await screen.findByRole('button', { name: 'Open the check of order SN-1' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Why it was marked');
  return dialog;
};
const click = (root: HTMLElement, name: string) =>
  fireEvent.click(within(root).getByRole('button', { name }));

beforeEach(() => {
  query.value = '';
  vi.mocked(listChecks).mockReset().mockResolvedValue(page());
  vi.mocked(getSalesJumps).mockReset().mockResolvedValue({ shops: [] });
  vi.mocked(getCheck).mockReset().mockResolvedValue(check());
  vi.mocked(approveCheck).mockReset();
  vi.mocked(cancelCheck).mockReset();
  vi.mocked(getFraudSettings).mockReset();
  vi.mocked(setFraudSetting).mockReset();
});
afterEach(cleanup);

describe('order checks (plan/55 FR2)', () => {
  it('lists waiting orders in plain words, the strong sign first', async () => {
    show();
    const row = (await screen.findByText('SN-1')).closest('li');
    if (!row) throw new Error('no row');
    const signs = within(row)
      .getAllByRole('listitem')
      .map((x) => x.textContent);
    expect(signs[0]).toBe(
      'High amount from a buyer without a delivered order ($900.00, limit $500.00)',
    );
    expect(signs[1]).toBe('First order');
    expect(screen.getByRole('tab', { name: 'Waiting (1)' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Limits' })).toBeNull();
  });

  it('notes a shop with a sudden jump, and says when that note is missing (FR-Q1)', async () => {
    vi.mocked(getSalesJumps).mockRejectedValueOnce(new AdminApiError('INTERNAL_ERROR', 500));
    vi.mocked(getSalesJumps).mockResolvedValueOnce({
      shops: [{ sellerId: ID, name: 'Fast Shop', weekMinor: 900_000, averageWeekMinor: 10_000 }],
    });
    show();
    await screen.findByText('SN-1');
    expect(screen.getByText('The sales note could not be loaded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const link = await screen.findByRole('link', { name: 'Fast Shop' });
    expect(link.getAttribute('href')).toBe(`/en/x/sellers?target=${ID}`);
    expect(screen.getByText('$9,000.00 in 7 days, usual week $100.00')).toBeTruthy();
  });

  it('a tab change clears the old rows at once', async () => {
    show();
    await screen.findByText('SN-1');
    vi.mocked(listChecks).mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('tab', { name: 'Decided' }));
    await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
    expect(vi.mocked(listChecks).mock.lastCall?.[0]).toMatchObject({ tab: 'decided' });
  });

  it('offline and a server error read differently, and can be tried again', async () => {
    vi.mocked(listChecks).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    show();
    expect(await screen.findByText(/You are offline/)).toBeTruthy();
    vi.mocked(listChecks).mockRejectedValueOnce(new AdminApiError('INTERNAL_ERROR', 500));
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('SN-1')).toBeTruthy();
  });

  it('approve: one request for a double click, then the decision shows', async () => {
    show();
    const dialog = await openModal();
    click(dialog, 'Approve order');
    vi.mocked(approveCheck).mockResolvedValue({ check: decided, buyerSuspended: null });
    const confirm = within(dialog).getByRole('button', { name: 'Approve order' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await within(dialog).findByText('Approved')).toBeTruthy();
    expect(approveCheck).toHaveBeenCalledTimes(1);
    expect(approveCheck).toHaveBeenCalledWith(ID, { note: null });
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).toBeNull();
    expect(await screen.findByText('Order SN-1 goes on.')).toBeTruthy();
  });

  it('cancel needs a note; suspending is a choice of its own', async () => {
    show();
    const dialog = await openModal();
    click(dialog, 'Cancel order');
    click(dialog, 'Cancel order');
    expect(within(dialog).getByRole('alert').textContent).toBe('Write at least 3 characters.');
    expect(cancelCheck).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Staff note'), {
      target: { value: ' stolen card ' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    vi.mocked(cancelCheck).mockResolvedValue({
      check: check({ state: 'cancelled', decidedAt: AT }),
      buyerSuspended: false,
    });
    click(dialog, 'Cancel order');
    expect(await screen.findByText(/the buyer could not be suspended/)).toBeTruthy();
    expect(cancelCheck).toHaveBeenCalledWith(ID, { note: 'stolen card', suspendBuyer: true });
  });

  it('no suspend box without the permission (FR-U23)', async () => {
    show({ canSuspend: false });
    const dialog = await openModal();
    click(dialog, 'Cancel order');
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });

  it('someone was faster: says so and shows their decision (FR-U24)', async () => {
    show();
    const dialog = await openModal();
    click(dialog, 'Approve order');
    vi.mocked(approveCheck).mockRejectedValue(new AdminApiError('ORDER_CHECK_DECIDED', 409));
    vi.mocked(getCheck).mockResolvedValue(decided);
    click(dialog, 'Approve order');
    expect(await within(dialog).findByText(/ann@test.local/)).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toMatch(/already decided/);
  });

  it('offline while deciding: the note stays and the order still waits (FR-R4)', async () => {
    show();
    const dialog = await openModal();
    click(dialog, 'Approve order');
    fireEvent.change(within(dialog).getByLabelText('Staff note (optional)'), {
      target: { value: 'phoned' },
    });
    vi.mocked(approveCheck).mockRejectedValue(new AdminApiError('OFFLINE', 0));
    click(dialog, 'Approve order');
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/You are offline/);
    expect(within(dialog).getByDisplayValue('phoned')).toBeTruthy();
  });

  it('the bell link opens the order, and a new alert reloads the list', async () => {
    query.value = `target=${ID}`;
    show();
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(getCheck).toHaveBeenCalledWith(ID);
    await waitFor(() => expect(listChecks).toHaveBeenCalled());
    const before = vi.mocked(listChecks).mock.calls.length;
    emitStaffAlert('order.held');
    await waitFor(() => expect(vi.mocked(listChecks).mock.calls.length).toBe(before + 1));
  });
});

describe('fraud limits (plan/55 FR-D4)', () => {
  const settings = (): AdminFraudSetting[] =>
    FRAUD_SETTING_KEYS.map((key) => ({
      key,
      enabled: FRAUD_SETTINGS[key].enabled,
      value: FRAUD_SETTINGS[key].value,
      updatedAt: null,
      updatedByName: null,
    }));
  const open = async () => {
    vi.mocked(getFraudSettings).mockResolvedValue({
      settings: settings(),
      last30Days: { strong: 2, checked: 40 },
      signs: [{ code: 'shared_address', found: 7, approved: 5, cancelled: 1 }],
    });
    renderAdmin(<LimitsView locale="en" basePath="x" />);
    return screen.findByLabelText('High amount from a new buyer');
  };

  it('shows every limit, money in dollars, and how many would have waited', async () => {
    const box = await open();
    expect(box).toHaveProperty('value', '500');
    expect(screen.getAllByRole('switch')).toHaveLength(FRAUD_SETTING_KEYS.length);
    expect(screen.getByText(/2 of 40 orders/)).toBeTruthy();
    expect(screen.getByText('Last 30 days: 7 orders. Staff approved 5, cancelled 1.')).toBeTruthy();
  });

  it.each(['', 'abc', '9', '100001', '10.123', '-20'])('refuses "%s"', async (text) => {
    const box = await open();
    fireEvent.change(box, { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Save High amount from a new buyer' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter a number from $10.00 to $100,000.00.',
    );
    expect(setFraudSetting).not.toHaveBeenCalled();
  });

  it('saves cents with the version it was read with', async () => {
    const box = await open();
    fireEvent.change(box, { target: { value: '750.50' } });
    vi.mocked(setFraudSetting).mockResolvedValue({
      key: 'new_buyer_high_value',
      enabled: true,
      value: 75_050,
      updatedAt: AT,
      updatedByName: 'ann@test.local',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save High amount from a new buyer' }));
    expect(await screen.findByText(/Changed by ann@test.local/)).toBeTruthy();
    expect(setFraudSetting).toHaveBeenCalledWith('new_buyer_high_value', {
      enabled: true,
      value: 75_050,
      expectedUpdatedAt: null,
    });
  });

  it('changed by someone else: says so and loads the new values', async () => {
    await open();
    vi.mocked(setFraudSetting).mockRejectedValue(new AdminApiError('CONFLICT', 409));
    fireEvent.click(screen.getByRole('switch', { name: 'Hold risky orders on or off' }));
    expect(await screen.findByText(/Someone else changed this/)).toBeTruthy();
    expect(getFraudSettings).toHaveBeenCalledTimes(2);
  });
});
