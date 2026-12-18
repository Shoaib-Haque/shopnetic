import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { AdminApiError } from '@/features/admin-api/client';
import { switchToOwnStaff } from '@/features/carrier-labels/api';
import { renderAdmin } from '@/test/render';
import { CarrierBox, canSwitchToOwnStaff } from './carrier-box';

vi.mock('@/features/carrier-labels/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/carrier-labels/api')>();
  return { ...real, switchToOwnStaff: vi.fn() };
});

const BOX = '0c2a0000-0000-4000-8000-000000000001';
type Box = Parameters<typeof canSwitchToOwnStaff>[0];
const box = (patch: Partial<Box> = {}): Box => ({
  id: BOX,
  boxNo: 1,
  status: 'waiting',
  way: 'carrier',
  trackingNo: null,
  label: null,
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
});
