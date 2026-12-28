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

const open = () =>
  render(
    <NextIntlClientProvider locale="en" messages={catalog}>
      <AisleQuickPickSheet
        open
        onClose={() => undefined}
        slug="tee"
        locale="en"
        title="Tee"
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
