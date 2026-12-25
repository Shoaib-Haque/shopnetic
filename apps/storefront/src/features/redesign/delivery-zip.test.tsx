import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import catalogMessages from '../../../messages/en/catalog.json';
import { AisleZipPicker } from './components/aisle-zip-picker';
import { __resetDeliveryZipForTests, saveZip } from './delivery-zip';

const session = vi.hoisted(() => ({ value: { status: 'anon' } as object }));
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session.value }));

const address = {
  id: '018f0000-0000-7000-8000-000000000001',
  accountId: '018f0000-0000-7000-8000-000000000002',
  fullName: 'Test Buyer',
  line1: '1 Test St',
  line2: null,
  city: 'San Francisco',
  state: 'CA',
  postalCode: '94105',
  phone: null,
  country: 'US',
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const answer = (data: unknown[], ok = true) =>
  vi.fn(async () => new Response(JSON.stringify({ data }), { status: ok ? 200 : 500 }));

function show() {
  render(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      <AisleZipPicker />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  __resetDeliveryZipForTests();
  saveZip('10001');
});
afterEach(() => {
  cleanup();
  saveZip('');
  vi.unstubAllGlobals();
  session.value = { status: 'anon' };
});

describe('delivery ZIP (plan/54 SR-T19)', () => {
  it('uses the ZIP on the device for a visitor, without asking for addresses', async () => {
    const fetchMock = answer([]);
    vi.stubGlobal('fetch', fetchMock);
    show();
    expect(await screen.findByRole('button', { name: 'Deliver to 10001' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lets the default address win, and offers no field for it', async () => {
    session.value = { status: 'user', user: { id: 'a' } };
    vi.stubGlobal(
      'fetch',
      answer([{ ...address, isDefault: false, postalCode: '60601' }, address]),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Deliver to 94105' }));
    expect(screen.getByText(/default address/)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.cookie).not.toContain('94105');
  });

  it('falls back to the device when there is no address or it cannot be read', async () => {
    session.value = { status: 'user', user: { id: 'b' } };
    vi.stubGlobal('fetch', answer([], false));
    show();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Deliver to 10001' })).toBeTruthy(),
    );
  });
});
