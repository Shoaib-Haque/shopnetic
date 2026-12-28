// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import catalog from '../../../../messages/en/catalog.json';
import { AisleQuickPickSheet } from './aisle-quick-pick-sheet';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (variantId?: string) =>
  render(
    <NextIntlClientProvider locale="en" messages={catalog}>
      <AisleQuickPickSheet
        open
        onClose={() => undefined}
        slug="tee"
        locale="en"
        title="Tee"
        variantId={variantId}
        onAdded={() => undefined}
      />
    </NextIntlClientProvider>,
  );

it('says the buyer is offline when the options cannot be reached', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  open();
  expect((await screen.findByRole('alert')).textContent).toMatch(/offline/);
});

it('says the options could not be loaded when the server fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
  open();
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not load the options right now.',
  );
});

it('opens on the variant the tile shows, or on the first one in stock when that is sold out', async () => {
  const variant = (id: string, priceMinor: number, inStock: boolean) => ({
    id,
    sku: id,
    title: id,
    options: [],
    buyBoxOfferId: `offer-${id}`,
    offers: [{ id: `offer-${id}`, priceMinor, currency: 'USD', inStock, sellerName: 'Shop' }],
  });
  const data = {
    media: [],
    variants: [variant('S', 1999, true), variant('M', 1403, true), variant('L', 1500, false)],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data }))),
  );
  const chosen = async () =>
    (await screen.findAllByRole('button', { pressed: true })).map((b) => b.textContent);
  open('M');
  expect(await chosen()).toEqual(['M']);
  cleanup();
  open('L');
  expect(await chosen()).toEqual(['S']);
});
