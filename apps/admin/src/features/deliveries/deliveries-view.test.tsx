import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryParcel } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { DeliveriesView } from './deliveries-view';

// Return pickups have their own fetches and tests (return-pickups-panel.test.tsx); keep them out of
// this test's queued fetch replies.
vi.mock('./return-pickups-panel', () => ({ ReturnPickupsPanel: () => null }));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function parcel(n: number, o: Partial<DeliveryParcel> = {}): DeliveryParcel {
  return {
    boxNo: 1,
    boxCount: 1,
    id: id(n),
    orderNumber: `SN-${n}`,
    status: 'packed',
    shopName: 'Shopnetic Retail',
    itemCount: 2,
    paymentMethodType: 'card',
    packedAt: '2026-11-25T08:00:00.000Z',
    pickupPlaces: [
      {
        name: 'Store',
        line1: '1 Congress Ave',
        line2: null,
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    ],
    toCity: 'San Francisco',
    toState: 'CA',
    mine: false,
    assignedAt: null,
    pickedUpAt: null,
    payment: 'ok',
    cashMinor: null,
    attempts: 0,
    nextAttemptAt: null,
    receiver: null,
    parcelCode: null,
    ...o,
  };
}
const own = (n: number, o: Partial<DeliveryParcel> = {}) =>
  parcel(n, {
    mine: true,
    receiver: {
      name: 'Jane Buyer',
      line1: '123 Market St',
      line2: null,
      city: 'San Francisco',
      state: 'CA',
      postalCode: '94105',
      phone: '+14155552671',
    },
    ...o,
  });

const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const list = (
  data: DeliveryParcel[],
  counts: { pickup: number; mine: number; cashMinor?: number } = { pickup: 1, mine: 1 },
  nextCursor: string | null = null,
) => json({ data, meta: { nextCursor, counts: { cashMinor: 0, ...counts } } });
const fail = (code: string, status: number) => json({ error: { code, status } }, status);

const fetchMock = vi.fn<typeof fetch>();
const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`);

function show(view: 'pickup' | 'mine', first: Response) {
  fetchMock.mockResolvedValueOnce(first);
  renderAdmin(<DeliveriesView locale="en" initialView={view} />);
}
async function openPickup() {
  fireEvent.click(await screen.findByRole('button', { name: 'Pick up parcel SN-1' }));
  return within(await screen.findByRole('dialog'));
}
function enter(dialog: ReturnType<typeof within>, code = '7f3k2') {
  fireEvent.change(dialog.getByLabelText('Parcel code'), { target: { value: code } });
  fireEvent.click(dialog.getByRole('button', { name: 'Pick up' }));
}

describe('DeliveriesView', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the pool without buyer data; take moves the card and the counts', async () => {
    show('pickup', list([parcel(1), parcel(2)], { pickup: 2, mine: 0 }));
    expect(screen.getByRole('status', { name: 'Loading parcels' })).toBeInTheDocument();
    expect(await screen.findByText('SN-1')).toBeInTheDocument();
    expect(screen.getAllByText('To San Francisco, CA')).toHaveLength(2);
    expect(screen.getAllByText('1 Congress Ave, Austin, TX 78701')).toHaveLength(2);

    fetchMock.mockResolvedValueOnce(json({ data: own(1) }));
    const button = screen.getByRole('button', { name: 'Take parcel SN-1' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
    expect(screen.getByRole('button', { name: /To pick up 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mine 1/ })).toBeInTheDocument();
    expect(calls().slice(1)).toEqual([`POST /api/delivery/parcels/${id(1)}/take`]);
  });

  it('someone else was faster: told, and the card leaves', async () => {
    show('pickup', list([parcel(1)], { pickup: 1, mine: 0 }));
    fetchMock.mockResolvedValueOnce(fail('PARCEL_TAKEN', 409));
    fireEvent.click(await screen.findByRole('button', { name: 'Take parcel SN-1' }));
    expect(
      await screen.findByText('Someone else has already taken this parcel.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('No parcels to pick up.')).toBeInTheDocument();
  });

  it('a broken take keeps the card', async () => {
    show('pickup', list([parcel(1)]));
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    fireEvent.click(await screen.findByRole('button', { name: 'Take parcel SN-1' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByText('SN-1')).toBeInTheDocument();
  });

  it('pick up: normalizes the code, says take it, shows the phone afterwards', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock.mockResolvedValueOnce(
      json({ data: own(1, { status: 'picked_up', parcelCode: 'P-7F3K2' }) }),
    );
    enter(dialog);
    expect(await dialog.findByText('Paid. Take the parcel')).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ parcelCode: 'P-7F3K2' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('link', { name: 'Call +14155552671' })).toHaveAttribute(
      'href',
      'tel:+14155552671',
    );
    expect(screen.queryByRole('button', { name: /Pick up parcel/ })).toBeNull();
  });

  it('cash on delivery never says paid', async () => {
    show('mine', list([own(1, { paymentMethodType: 'cod' })]));
    const dialog = await openPickup();
    expect(dialog.queryByText(/card is charged/)).toBeNull();
    fetchMock.mockResolvedValueOnce(
      json({ data: own(1, { paymentMethodType: 'cod', status: 'picked_up' }) }),
    );
    enter(dialog);
    expect(await dialog.findByText('Not paid yet. Take the parcel')).toBeInTheDocument();
    expect(dialog.queryByText('Paid. Take the parcel')).toBeNull();
  });

  it('an impossible code is not sent; a wrong one can be corrected', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    enter(dialog, '7F3KO');
    expect(dialog.getByText(/never has 0, 1, O, I or L/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(fail('CODE_INVALID', 422));
    dialog.getByLabelText('Parcel code').focus();
    enter(dialog, 'P-22222');
    expect(dialog.getByLabelText('Parcel code')).not.toBeDisabled();
    expect(await dialog.findByText(/not the code of this parcel/)).toBeInTheDocument();
    expect(dialog.getByLabelText('Parcel code')).toHaveValue('P-22222');
  });

  it('declined: do not take it, can be tried again', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock
      .mockResolvedValueOnce(fail('CAPTURE_FAILED', 402))
      .mockResolvedValueOnce(json({ data: own(1, { payment: 'declined' }) }));
    enter(dialog);
    expect(await dialog.findByRole('alert')).toHaveTextContent('Do not take this parcel');
    fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(dialog.getByLabelText('Parcel code')).toBeInTheDocument();
    expect(screen.getByText('Payment declined')).toBeInTheDocument();
  });

  it('declined for the last time: do not take it, no retry, the card leaves', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock
      .mockResolvedValueOnce(fail('CAPTURE_FAILED', 402))
      .mockResolvedValueOnce(fail('PARCEL_NOT_FOUND', 404));
    enter(dialog);
    expect(await dialog.findByText(/cannot be made any more/)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('SN-1')).toBeNull();
  });

  it('cancelled by the seller meanwhile: do not take it', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock
      .mockResolvedValueOnce(fail('CONFLICT', 409))
      .mockResolvedValueOnce(fail('PARCEL_NOT_FOUND', 404));
    enter(dialog);
    expect(await dialog.findByText(/cancelled or is no longer assigned/)).toBeInTheDocument();
  });

  it('declined but the card state cannot be read: still do not take it', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock
      .mockResolvedValueOnce(fail('CAPTURE_FAILED', 402))
      .mockRejectedValueOnce(new TypeError('network'));
    enter(dialog);
    expect(await dialog.findByText('Do not take this parcel')).toBeInTheDocument();
  });

  it.each([
    ['paid', () => json({ data: own(1, { status: 'picked_up' }) }), 'Paid. Take the parcel'],
    ['declined', () => json({ data: own(1, { payment: 'declined' }) }), 'Do not take this parcel'],
    ['gone', () => fail('PARCEL_NOT_FOUND', 404), 'Do not take this parcel'],
  ])('no answer from the bank: waits, then %s', async (_name, answer, text) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fetchMock.mockResolvedValueOnce(json({ data: own(1, { payment: 'checking' }) }));
    enter(dialog);
    expect(await dialog.findByText('Checking the payment')).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(json({ data: own(1, { payment: 'checking' }) }));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(dialog.getByText('Checking the payment')).toBeInTheDocument();
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    fetchMock.mockImplementationOnce(() => Promise.resolve(answer()));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(dialog.getByText(text)).toBeInTheDocument();
    const before = fetchMock.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('a parcel being checked cannot be given back; opened again it still waits', async () => {
    show('mine', list([own(1, { payment: 'checking' })]));
    expect(await screen.findByRole('button', { name: 'Give back parcel SN-1' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Pick up parcel SN-1' }));
    expect(await screen.findByText('Checking the payment')).toBeInTheDocument();
  });

  it('give back', async () => {
    show('mine', list([own(1)], { pickup: 0, mine: 1 }));
    fetchMock.mockResolvedValueOnce(json(null, 204));
    fireEvent.click(await screen.findByRole('button', { name: 'Give back parcel SN-1' }));
    await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
    expect(screen.getByRole('button', { name: /To pick up 1/ })).toBeInTheDocument();
  });

  it('a list that cannot be read: message and try again; a malformed body too', async () => {
    show('pickup', fail('INTERNAL', 500));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    fetchMock.mockResolvedValueOnce(json({ data: [{ id: 'x' }] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(list([parcel(1)]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SN-1')).toBeInTheDocument();
  });

  it('an answer of the old tab is dropped', async () => {
    let slow: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (slow = r)));
    renderAdmin(<DeliveriesView locale="en" initialView="pickup" />);
    fetchMock.mockResolvedValueOnce(list([own(2)]));
    fireEvent.click(screen.getByRole('button', { name: /Mine/ }));
    expect(await screen.findByText('SN-2')).toBeInTheDocument();
    await act(async () => slow(list([parcel(1)])));
    expect(screen.queryByText('SN-1')).toBeNull();
    expect(window.location.search).toBe('?view=mine');
  });

  it('load more adds without repeats', async () => {
    show('pickup', list([parcel(1)], { pickup: 2, mine: 0 }, id(1)));
    fetchMock.mockResolvedValueOnce(list([parcel(1), parcel(2)], { pickup: 2, mine: 0 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('SN-2')).toBeInTheDocument();
    expect(screen.getAllByText('SN-1')).toHaveLength(1);
    expect(calls()[1]).toContain(`cursor=${id(1)}`);
  });

  it('offline: message, actions off', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    show('pickup', list([parcel(1)]));
    expect(await screen.findByRole('button', { name: 'Take parcel SN-1' })).toBeDisabled();
    expect(screen.getByText(/appear to be offline/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('a browser without a camera says to type the code', async () => {
    show('mine', list([own(1)]));
    const dialog = await openPickup();
    fireEvent.click(dialog.getByRole('button', { name: 'Scan with camera' }));
    expect(await dialog.findByText(/Please type the code/)).toBeInTheDocument();
  });

  describe('at the door', () => {
    const carried = (o: Partial<DeliveryParcel> = {}) =>
      own(1, { status: 'picked_up', parcelCode: 'P-7F3K2', ...o });
    const body = (): unknown => {
      const init = fetchMock.mock.calls.at(-1)?.[1];
      return JSON.parse(String(init?.body));
    };
    async function open(button: string) {
      fireEvent.click(await screen.findByRole('button', { name: button }));
      return within(await screen.findByRole('dialog'));
    }
    const openDeliver = () => open('Parcel SN-1 delivered');
    const openFailed = () => open('Could not deliver parcel SN-1');

    it('delivered with the code: name and six digits needed, then the parcel leaves', async () => {
      show('mine', list([carried()]));
      const d = await openDeliver();
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(d.getByText('Please enter the name.')).toBeTruthy();
      expect(d.getByText('The code has 6 digits.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fireEvent.change(d.getByLabelText(/Who took it/), { target: { value: 'Jane' } });
      fireEvent.change(d.getByLabelText("Buyer's code"), { target: { value: '01a2-345' } });
      fetchMock.mockResolvedValueOnce(json(null, 204));
      const submit = d.getByRole('button', { name: 'Delivered' });
      fireEvent.click(submit);
      fireEvent.click(submit);
      await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
      expect(calls()).toEqual([
        'GET /api/delivery/parcels?view=mine',
        `POST /api/delivery/parcels/${id(1)}/deliver`,
      ]);
      expect(body()).toEqual({ receivedBy: 'Jane', code: '012345' });
    });

    it('wrong code: said at the field; locked: only a reason is left', async () => {
      show('mine', list([carried()]));
      const d = await openDeliver();
      fireEvent.change(d.getByLabelText(/Who took it/), { target: { value: 'Jane' } });
      fireEvent.change(d.getByLabelText("Buyer's code"), { target: { value: '111111' } });
      fetchMock.mockResolvedValueOnce(fail('CODE_INVALID', 422));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(await d.findByText(/Ask the buyer again/)).toBeTruthy();
      fetchMock.mockResolvedValueOnce(fail('CODE_LOCKED', 422));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(await d.findByText(/Too many wrong codes/)).toBeTruthy();
      expect(d.queryByLabelText("Buyer's code")).toBeNull();
      expect(d.queryByRole('button', { name: 'Enter the code' })).toBeNull();
      expect(d.queryByText(/at least 3 characters/)).toBeNull();
      fireEvent.change(d.getByLabelText('Why is there no code?'), { target: { value: 'Locked' } });
      // Still locked when the next answer is an error.
      fetchMock.mockRejectedValueOnce(new TypeError('network'));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(await d.findByText(/appear to be offline/)).toBeTruthy();
      expect(d.getByLabelText('Why is there no code?')).toHaveProperty('value', 'Locked');
      fetchMock.mockResolvedValueOnce(json(null, 204));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
      expect(body()).toEqual({ receivedBy: 'Jane', withoutCodeReason: 'Locked' });
    });

    it('no answer keeps the dialog and what was typed', async () => {
      show('mine', list([carried()]));
      const d = await openDeliver();
      fireEvent.change(d.getByLabelText(/Who took it/), { target: { value: 'Jane' } });
      fireEvent.change(d.getByLabelText("Buyer's code"), { target: { value: '111111' } });
      fetchMock.mockRejectedValueOnce(new TypeError('network'));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(await d.findByText(/appear to be offline/)).toBeTruthy();
      expect(d.getByLabelText(/Who took it/)).toHaveProperty('value', 'Jane');
    });

    it('cash on delivery: exact amount, confirmed, no code; the cash tab grows', async () => {
      show('mine', list([carried({ paymentMethodType: 'cod', cashMinor: 2704 })]));
      expect(await screen.findByText('Take $27.04 in cash')).toBeTruthy();
      const d = await openDeliver();
      expect(d.getByText('Take exactly $27.04')).toBeTruthy();
      expect(d.queryByLabelText("Buyer's code")).toBeNull();
      expect(d.queryByRole('button', { name: 'No code available' })).toBeNull();
      fireEvent.change(d.getByLabelText(/Who took it/), { target: { value: 'Jane' } });
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      expect(d.getByText('Please confirm that you have the cash.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fireEvent.click(d.getByRole('checkbox', { name: 'I have received exactly $27.04.' }));
      fetchMock.mockResolvedValueOnce(json(null, 204));
      fireEvent.click(d.getByRole('button', { name: 'Delivered' }));
      await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
      expect(body()).toEqual({ receivedBy: 'Jane', cashMinor: 2704 });
      expect(screen.getByRole('button', { name: 'Cash $27.04' })).toBeTruthy();
    });

    it('cash tab: total, parcels, hand-ins; an error can be tried again', async () => {
      show('mine', list([carried()]));
      await screen.findByText('SN-1');
      fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
      fireEvent.click(screen.getByRole('button', { name: /Cash/ }));
      expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
      expect(screen.queryByText('SN-1')).toBeNull();
      fetchMock.mockResolvedValueOnce(
        json({
          data: {
            totalMinor: 2704,
            parcelCount: 1,
            parcels: [
              {
                id: id(7),
                orderNumber: 'SN-7',
                shopName: 'Retail',
                amountMinor: 2704,
                collectedAt: '2026-11-25T08:00:00.000Z',
              },
            ],
            handins: [
              {
                id: id(8),
                expectedMinor: 5000,
                receivedMinor: 4990,
                differenceMinor: -10,
                createdAt: '2026-11-24T08:00:00.000Z',
              },
            ],
          },
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('SN-7')).toBeTruthy();
      expect(screen.getByText('$0.10 missing')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Cash $27.04' })).toBeTruthy();
    });

    it('a failed attempt stays in the list with its number', async () => {
      show('mine', list([carried()]));
      const d = await openFailed();
      fireEvent.click(d.getByRole('button', { name: 'Save attempt' }));
      expect(d.getByText('Please choose a reason.')).toBeTruthy();
      fireEvent.click(d.getByLabelText('Other reason'));
      fireEvent.click(d.getByRole('button', { name: 'Save attempt' }));
      expect(d.getByText('Please say what happened.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      fireEvent.click(d.getByLabelText('Nobody home'));
      fetchMock.mockResolvedValueOnce(
        json({ data: carried({ attempts: 1, nextAttemptAt: '2099-01-01T00:00:00.000Z' }) }),
      );
      fireEvent.click(d.getByRole('button', { name: 'Save attempt' }));
      expect(await screen.findByText(/Attempt 2 of 3/)).toBeTruthy();
      expect(body()).toEqual({ attemptNo: 1, reason: 'nobody_home' });
    });

    it('too soon: only the reasons that send it back work', async () => {
      show('mine', list([carried({ attempts: 1, nextAttemptAt: '2099-01-01T00:00:00.000Z' })]));
      const d = await openFailed();
      fireEvent.click(d.getByLabelText('Nobody home'));
      expect(d.getByText(/less than 4 hours ago/)).toBeTruthy();
      expect(d.getByRole('button', { name: 'Save attempt' })).toHaveProperty('disabled', true);
      fireEvent.click(d.getByLabelText('Buyer refused it'));
      expect(d.getByText(/without the shipping/)).toBeTruthy();
      fireEvent.click(d.getByLabelText('Parcel damaged'));
      expect(d.getByText(/all the money back/)).toBeTruthy();
      fetchMock.mockResolvedValueOnce(
        json({ data: carried({ status: 'returning', attempts: 2, receiver: null }) }),
      );
      fireEvent.click(d.getByRole('button', { name: 'Back to the shop' }));
      expect(await screen.findByText(/Bring this parcel back/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Parcel SN-1 delivered' })).toBeNull();
      expect(screen.getByText(/1 Congress Ave/)).toBeTruthy();
    });

    it('the third failure says that it goes back', async () => {
      show('mine', list([carried({ attempts: 2, nextAttemptAt: '2020-01-01T00:00:00.000Z' })]));
      const d = await openFailed();
      fireEvent.click(d.getByLabelText('Nobody home'));
      expect(d.getByText(/goes back to the shop/)).toBeTruthy();
      expect(d.getByRole('button', { name: 'Back to the shop' })).toBeTruthy();
    });

    it('reassigned meanwhile: the dialog closes and the card goes', async () => {
      show('mine', list([carried()]));
      const d = await openFailed();
      fireEvent.click(d.getByLabelText('Nobody home'));
      fetchMock
        .mockResolvedValueOnce(fail('PARCEL_NOT_FOUND', 404))
        .mockResolvedValueOnce(fail('PARCEL_NOT_FOUND', 404));
      fireEvent.click(d.getByRole('button', { name: 'Save attempt' }));
      await waitFor(() => expect(screen.queryByText('SN-1')).toBeNull());
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('two boxes of one order can be told apart (plan/50 SH-T14)', async () => {
    show(
      'pickup',
      list([
        parcel(1, { boxNo: 1, boxCount: 2 }),
        parcel(2, { orderNumber: 'SN-1', boxNo: 2, boxCount: 2 }),
      ]),
    );
    expect(await screen.findByText('Box 1 of 2')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json({ data: own(2) }));
    fireEvent.click(screen.getByRole('button', { name: 'Take parcel SN-1, box 2 of 2' }));
    await waitFor(() => expect(screen.queryByText('Box 2 of 2')).toBeNull());
    expect(calls().at(-1)).toContain(`/parcels/${id(2)}/take`);
    expect(await screen.findByText(/Parcel SN-1, box 2 of 2 is yours/)).toBeTruthy();
  });

  it('one of several boxes cannot be sent back yet: says so and sends nothing', async () => {
    show(
      'mine',
      list([own(1, { status: 'picked_up', parcelCode: 'P-7F3K2', boxNo: 1, boxCount: 2 })]),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Could not deliver parcel SN-1, box 1 of 2' }),
    );
    const d = within(await screen.findByRole('dialog'));
    fireEvent.click(d.getByLabelText('Buyer refused it'));
    expect(d.getByText(/cannot go back on its own yet/)).toBeTruthy();
    expect(d.queryByText(/gets the money back/)).toBeNull();
    expect(d.getByRole('button', { name: 'Back to the shop' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(d.getByLabelText('Nobody home'));
    expect(d.getByRole('button', { name: 'Save attempt' }).hasAttribute('disabled')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
