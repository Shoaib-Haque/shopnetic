import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import catalog from '../../../../messages/en/catalog.json';
import { saveZip } from '@/features/redesign/delivery-zip';
import { __resetZipEstimateForTests } from '@/features/redesign/use-zip-estimate';
import { PdpDeliveryDate } from './pdp-delivery-date';

const session = vi.hoisted(() => ({ status: 'user' }));
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({ usePathname: () => '/en/product/tee' }));

const answer = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const show = () =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={catalog}>
      <PdpDeliveryDate handlingDays={2} locale="en" />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  session.status = 'user';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T10:00:00.000Z') });
});
afterEach(() => {
  cleanup();
  saveZip('');
  __resetZipEstimateForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PdpDeliveryDate', () => {
  it('adds handling days and the last zone day for the default address', async () => {
    answer({ data: { delivers: true, daysMin: 2, daysMax: 5 } });
    show();
    expect(await screen.findByText('Get it by Thu, Dec 24')).toBeTruthy();
  });

  it.each([
    ['no default address', null, 'Enter your address at checkout for a delivery date'],
    [
      'a zone without delivery',
      { delivers: false, daysMin: 2, daysMax: 5 },
      'We do not deliver to your default address',
    ],
  ])('%s', async (_name, data, text) => {
    answer({ data });
    show();
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('asks a visitor to sign in, without a request', () => {
    session.status = 'anon';
    const fetchMock = answer({});
    show();
    expect(
      screen.getByRole('link', { name: 'Sign in for a delivery date' }).getAttribute('href'),
    ).toBe('/en/login?next=%2Fen%2Fproduct%2Ftee');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the day', { delivers: true, daysMin: 2, daysMax: 5, feeMinor: 499 }, 'Get it by Thu, Dec 24'],
    [
      'no delivery',
      { delivers: false, daysMin: null, daysMax: null, feeMinor: null },
      'We do not deliver to ZIP 10001 yet.',
    ],
  ])('tells a visitor with a ZIP code %s (plan/54 SR-P13)', async (_name, data, text) => {
    session.status = 'anon';
    saveZip('10001');
    const fetchMock = answer({ data: { postalCode: '10001', ...data } });
    show();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still offers to sign in when the ZIP estimate fails', async () => {
    session.status = 'anon';
    saveZip('10001');
    const fetchMock = answer({ error: { code: 'INTERNAL' } }, 500);
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByRole('link', { name: 'Sign in for a delivery date' })).toBeTruthy();
  });

  it.each([
    ['a server error', { error: { code: 'INTERNAL' } }, 500],
    ['a malformed answer', { data: { delivers: 'yes' } }, 200],
  ])('shows nothing extra after %s', async (_name, body, status) => {
    answer(body, status);
    const { container } = show();
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });
});
