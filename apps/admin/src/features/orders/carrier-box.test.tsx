import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { AdminApiError } from '@/features/admin-api/client';
import { markLostByCarrier, switchToOwnStaff } from '@/features/carrier-labels/api';
import { renderAdmin } from '@/test/render';
import { CarrierBox, canSwitchToOwnStaff } from './carrier-box';

vi.mock('@/features/carrier-labels/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/carrier-labels/api')>();
  return { ...real, switchToOwnStaff: vi.fn(), markLostByCarrier: vi.fn() };
});

const BOX = '0c2a0000-0000-4000-8000-000000000001';
type Box = Parameters<typeof canSwitchToOwnStaff>[0];
const box = (patch: Partial<Box> = {}): Box => ({
  id: BOX,
  boxNo: 1,
  status: 'waiting',
  way: 'carrier',
  trackingNo: null,
  trackingUrl: null,
  trackingEvents: [],
  label: null,
  attentionReason: null,
  canMarkLost: false,
  ...patch,
});
const label = (status: NonNullable<Box['label']>['status']): Box['label'] => ({
  id: '0c2a0000-0000-4000-8000-000000000009',
  status,
  carrier: 'USPS',
  service: 'Ground',
  estDays: 3,
  trackingNo: null,
  failureCode: null,
  hasFile: false,
});

const show = (b: Box, canManage = true, onSwitched = vi.fn()) => {
  renderAdmin(
    <CarrierBox
      box={b}
      shop="Acme"
      canManage={canManage}
      disabled={false}
      onSwitched={onSwitched}
    />,
  );
  return onSwitched;
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('canSwitchToOwnStaff', () => {
  it('only a waiting carrier box without an open label', () => {
    expect(canSwitchToOwnStaff(box())).toBe(true);
    expect(canSwitchToOwnStaff(box({ label: label('failed') }))).toBe(true);
    expect(canSwitchToOwnStaff(box({ label: label('voided') }))).toBe(true);
    expect(canSwitchToOwnStaff(box({ label: label('buying') }))).toBe(false);
    expect(canSwitchToOwnStaff(box({ label: label('bought') }))).toBe(false);
    expect(canSwitchToOwnStaff(box({ status: 'packed' }))).toBe(false);
    expect(canSwitchToOwnStaff(box({ way: 'own_staff' }))).toBe(false);
  });
});

describe('CarrierBox', () => {
  it('own-staff boxes show nothing', () => {
    const { container } = renderAdmin(
      <CarrierBox
        box={box({ way: 'own_staff' })}
        shop="Acme"
        canManage
        disabled={false}
        onSwitched={vi.fn()}
      />,
    );
    expect(container.textContent).toBe('');
  });

  it('shows the carrier with tracking; no switch once bought', () => {
    show(box({ trackingNo: '9400111', label: label('bought'), status: 'packed' }));
    expect(screen.getByText('Delivered by carrier · tracking 9400111')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /own staff/ })).toBeNull();
  });

  it('without shipping:manage there is no switch', () => {
    show(box(), false);
    expect(screen.getByText('Delivered by carrier')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /own staff/ })).toBeNull();
  });

  it('switches with the note, once, then reloads', async () => {
    let resolve: () => void = () => undefined;
    vi.mocked(switchToOwnStaff).mockReturnValueOnce(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    const onSwitched = show(box());
    fireEvent.click(screen.getByRole('button', { name: 'Switch box 1 of Acme to own staff' }));
    fireEvent.change(await screen.findByLabelText('Note (optional)'), {
      target: { value: '  carrier down  ' },
    });
    const submit = screen.getByRole('button', { name: 'Switch to own staff' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    resolve();
    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
    expect(vi.mocked(switchToOwnStaff)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(switchToOwnStaff)).toHaveBeenCalledWith(BOX, { note: 'carrier down' });
  });

  it('offline keeps the dialog with its note', async () => {
    vi.mocked(switchToOwnStaff).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    const onSwitched = show(box());
    fireEvent.click(screen.getByRole('button', { name: 'Switch box 1 of Acme to own staff' }));
    fireEvent.change(await screen.findByLabelText('Note (optional)'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to own staff' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You are offline. Check your connection and try again.',
    );
    expect(screen.getByLabelText('Note (optional)')).toHaveProperty('value', 'x');
    expect(onSwitched).not.toHaveBeenCalled();
  });

  it('a box that changed meanwhile closes and reloads', async () => {
    vi.mocked(switchToOwnStaff).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    const onSwitched = show(box());
    fireEvent.click(screen.getByRole('button', { name: 'Switch box 1 of Acme to own staff' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to own staff' }));
    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
  });

  it('shows tracking, attentionReason, and Lost by carrier only with canManage + canMarkLost; requires note and guards double-click', async () => {
    let resolve: () => void = () => undefined;
    vi.mocked(markLostByCarrier).mockReturnValueOnce(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    show(
      box({
        status: 'picked_up',
        label: label('bought'),
        trackingNo: '9400111',
        trackingUrl: 'https://track.example.com/9400111',
        attentionReason: 'carrier_problem',
        updatedAt: '2026-12-18T10:00:00.000Z',
        canMarkLost: true,
        trackingEvents: [
          {
            status: 'FAILURE',
            substatus: 'Damaged',
            time: '2026-12-18T11:00:00.000Z',
            city: 'Austin',
            state: 'TX',
            country: 'US',
          },
        ],
      }),
      false,
    );
    expect(screen.getByTestId('carrier-attention').textContent).toContain('Carrier problem');
    expect(screen.getByText('Delivery problem')).toBeTruthy();
    expect(
      screen.getByTestId('carrier-tracking').querySelector('p.font-medium')?.textContent,
    ).toMatch(/Last news: \w{3} \d{1,2}, .*\d:\d\d/);
    expect(
      screen.queryByRole('button', { name: 'Mark box 1 of Acme as lost by carrier' }),
    ).toBeNull();

    cleanup();
    const onSwitched = show(
      box({
        status: 'picked_up',
        label: label('bought'),
        trackingNo: '9400111',
        updatedAt: '2026-12-18T10:00:00.000Z',
        canMarkLost: true,
      }),
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark box 1 of Acme as lost by carrier' }));
    const confirm = await screen.findByRole('button', { name: 'Mark as lost' });
    fireEvent.click(confirm);
    expect(await screen.findByText('Enter a note.')).toBeTruthy();
    expect(vi.mocked(markLostByCarrier)).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '  lost in hub  ' } });
    // Two clicks in the same frame: the button is not disabled yet, only the guard stops the second.
    act(() => {
      confirm.click();
      confirm.click();
    });
    resolve();
    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
    expect(vi.mocked(markLostByCarrier)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(markLostByCarrier)).toHaveBeenCalledWith(BOX, {
      note: 'lost in hub',
      expectedUpdatedAt: '2026-12-18T10:00:00.000Z',
    });
  });

  it('Lost by carrier keeps note on 500/offline and reloads on 409', async () => {
    vi.mocked(markLostByCarrier).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    const onSwitched = show(
      box({
        status: 'packed',
        label: label('bought'),
        trackingNo: '9400111',
        updatedAt: '2026-12-18T10:00:00.000Z',
        canMarkLost: true,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark box 1 of Acme as lost by carrier' }));
    fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'missing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as lost' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You are offline. Check your connection and try again.',
    );
    expect(screen.getByLabelText('Note')).toHaveProperty('value', 'missing');
    expect(onSwitched).not.toHaveBeenCalled();

    vi.mocked(markLostByCarrier).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as lost' }));
    await waitFor(() => expect(onSwitched).toHaveBeenCalledTimes(1));
  });
});
