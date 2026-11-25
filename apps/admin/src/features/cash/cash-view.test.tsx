import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashHolder } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { newId } from './api';
import { CashView } from './cash-view';
import type { CashTab } from './cash-tabs';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const AT = '2026-11-25T08:00:00.000Z';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (code: string, status: number) => json({ error: { code, status } }, status);

const holder = (n: number, o: Partial<CashHolder> = {}): CashHolder => ({
  staff: { id: id(n), email: `staff${n}@x.test` },
  totalMinor: 2704,
  parcelCount: 1,
  oldestAt: AT,
  own: false,
  ...o,
});
const summary = (totalMinor = 2704) =>
  json({
    data: {
      totalMinor,
      parcelCount: 1,
      parcels: [
        {
          id: id(5),
          orderNumber: 'SN-5',
          shopName: 'Retail',
          amountMinor: totalMinor,
          collectedAt: AT,
        },
      ],
    },
  });
const handin = (receivedMinor: number, note: string | null = null) => ({
  id: id(6),
  expectedMinor: 2704,
  receivedMinor,
  differenceMinor: receivedMinor - 2704,
  createdAt: AT,
  staff: { id: id(1), email: 'staff1@x.test' },
  confirmedBy: { id: id(9), email: 'admin@x.test' },
  note,
});

const fetchMock = vi.fn<typeof fetch>();
const answer = (...responses: Response[]) =>
  responses.forEach((r) => fetchMock.mockResolvedValueOnce(r));
const parse = (text: string): unknown => JSON.parse(text);
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url: String(url), body: parse(String(init?.body)) }));

function show(tab: CashTab, first: Response) {
  answer(first);
  renderAdmin(<CashView locale="en" initialTab={tab} />);
}
async function openHandin(...responses: Response[]) {
  answer(...responses);
  fireEvent.click(await screen.findByRole('button', { name: 'Receive cash of staff1@x.test' }));
  const d = within(await screen.findByRole('dialog'));
  await d.findByText('SN-5');
  return d;
}

describe('CashView', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('own cash has no button', async () => {
    show('holders', json({ data: [holder(1), holder(2, { own: true })] }));
    expect(await screen.findByText('staff2@x.test')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Receive cash of/ })).toHaveLength(1);
    expect(screen.getByText(/This is your own cash/)).toBeTruthy();
  });

  it('exact amount: one request for two clicks, the row leaves', async () => {
    show('holders', json({ data: [holder(1)] }));
    const d = await openHandin(summary());
    fireEvent.click(d.getByRole('button', { name: 'Confirm' }));
    expect(d.getByText('Enter an amount like 81.12.')).toBeTruthy();
    fireEvent.change(d.getByLabelText('Counted amount ($)'), { target: { value: '27.04' } });
    expect(d.queryByLabelText('Why is it different?')).toBeNull();
    answer(json({ data: handin(2704) }), json({ data: [] }));
    const submit = d.getByRole('button', { name: 'Confirm $27.04' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText('Nobody has cash to hand in.')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toMatchObject({
      staffAccountId: id(1),
      expectedMinor: 2704,
      receivedMinor: 2704,
    });
    expect(posts()[0]?.body).not.toHaveProperty('note');
  });

  it('another amount needs a note; sent again with the same id after an error', async () => {
    show('holders', json({ data: [holder(1)] }));
    const d = await openHandin(summary());
    fireEvent.change(d.getByLabelText('Counted amount ($)'), { target: { value: '27' } });
    expect(d.getByText('$0.04 is missing.')).toBeTruthy();
    fireEvent.click(d.getByRole('button', { name: 'Confirm $27.00' }));
    expect(d.getByText('Please say why (at least 3 characters).')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    fireEvent.change(d.getByLabelText('Why is it different?'), { target: { value: 'coins' } });
    answer(fail('INTERNAL', 500));
    fireEvent.click(d.getByRole('button', { name: 'Confirm $27.00' }));
    expect(await d.findByText('Something went wrong. Please try again.')).toBeTruthy();
    answer(json({ data: handin(2700, 'coins') }), json({ data: [] }));
    fireEvent.click(d.getByRole('button', { name: 'Confirm $27.00' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [a, b] = posts();
    expect(a?.body).toEqual(b?.body);
    expect(a?.body).toMatchObject({ receivedMinor: 2700, note: 'coins' });
  });

  it('the amount changed meanwhile: closed, told, reloaded', async () => {
    show('holders', json({ data: [holder(1)] }));
    const d = await openHandin(summary());
    fireEvent.change(d.getByLabelText('Counted amount ($)'), { target: { value: '27.04' } });
    answer(fail('CONFLICT', 409), json({ data: [holder(1, { totalMinor: 5408 })] }));
    fireEvent.click(d.getByRole('button', { name: 'Confirm $27.04' }));
    expect(await screen.findByText('$54.08')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/changed in the meantime/)).toBeTruthy();
  });

  it('hand-ins: difference, note, more', async () => {
    show('handins', json({ data: [handin(2700, 'coins')], meta: { nextCursor: id(6) } }));
    expect(await screen.findByText('$0.04 missing')).toBeTruthy();
    expect(screen.getByText('Note: coins')).toBeTruthy();
    answer(json({ data: [{ ...handin(2704), id: id(7) }], meta: { nextCursor: null } }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('In full')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('blocked buyers: cleared with a reason for exactly the parcels seen', async () => {
    const parcels = [1, 2].map((n) => ({
      id: id(n),
      orderNumber: `SN-${n}`,
      shopName: 'Retail',
      reason: 'refused',
      amountMinor: 2704,
      createdAt: AT,
    }));
    show('blocked', json({ data: [{ account: { id: id(3), email: 'b@x.test' }, parcels }] }));
    expect(await screen.findByText(/SN-1, Retail: Buyer refused it, \$27.04/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Allow cash on delivery again for b@x.test' }),
    );
    const d = within(await screen.findByRole('dialog'));
    fireEvent.click(d.getByRole('button', { name: 'Allow cash again' }));
    expect(d.getByText('Please say why (at least 3 characters).')).toBeTruthy();
    fireEvent.change(d.getByLabelText('Why?'), { target: { value: 'Called them' } });
    answer(json({ data: { success: true } }));
    fireEvent.click(d.getByRole('button', { name: 'Allow cash again' }));
    expect(await screen.findByText('No buyer is blocked.')).toBeTruthy();
    expect(posts()).toEqual([
      {
        url: `/api/admin/cod-blocks/${id(3)}/clear`,
        body: { parcelIds: [id(1), id(2)], note: 'Called them' },
      },
    ]);
  });

  it('load: skeleton, error, try again; a late answer of another tab is dropped', async () => {
    show('holders', fail('INTERNAL', 500));
    expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy();
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    let late: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    answer(json({ data: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Blocked buyers' }));
    expect(await screen.findByText('No buyer is blocked.')).toBeTruthy();
    late(json({ data: [holder(1)] }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('staff1@x.test')).toBeNull();
  });

  it('ids are valid and different', () => {
    const ids = [newId(), newId()];
    for (const x of ids) {
      expect(x).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set(ids).size).toBe(2);
  });
});
