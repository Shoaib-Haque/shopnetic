import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  shippingAdminViewSchema,
  type ShippingAdminView,
  type ShippingZoneView,
} from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import {
  createZone,
  deleteZone,
  getShipping,
  restoreZone,
  updateShippingSettings,
  updateZone,
} from './api';
import { ShippingView } from './shipping-view';
import { parseKg, parseZoneForm, splitZips, toZoneForm } from './zone-form';

vi.mock('./api', () => ({
  getShipping: vi.fn(),
  createZone: vi.fn(),
  updateZone: vi.fn(),
  deleteZone: vi.fn(),
  restoreZone: vi.fn(),
  updateShippingSettings: vi.fn(),
}));

const AT = '2026-12-16T10:00:00.000Z';
const zone = (n: number, patch: object = {}) => ({
  id: `01a22c12-0000-4000-8000-${String(n).padStart(12, '0')}`,
  name: 'Texas',
  states: ['TX'],
  zipPrefixes: ['750'],
  isRest: false,
  delivers: true,
  way: 'own_staff',
  baseFeeMinor: 599,
  baseWeightG: 1000,
  extraKgMinor: 100,
  freeOverMinor: null,
  daysMin: 1,
  daysMax: 3,
  updatedBy: null,
  updatedAt: AT,
  ...patch,
});
const view: ShippingAdminView = shippingAdminViewSchema.parse({
  zones: [
    zone(1),
    zone(2, { name: 'Islands', states: ['HI'], zipPrefixes: [], delivers: false }),
    zone(3, {
      name: 'Rest of USA',
      isRest: true,
      states: [],
      zipPrefixes: [],
      baseFeeMinor: 799,
      extraKgMinor: 150,
      freeOverMinor: 7500,
      daysMin: 2,
      daysMax: 5,
    }),
  ],
  settings: { returnPickupMinor: 499, defaultWeightG: 500, updatedBy: null, updatedAt: AT },
});
const texas = view.zones[0] ?? null;
const type = (label: string | RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const open = async (): Promise<void> => {
  renderAdmin(<ShippingView locale="en" />);
  await screen.findByRole('button', { name: 'Edit Texas' });
};

beforeEach(() => {
  vi.mocked(getShipping).mockResolvedValue(view);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('zone form rules', () => {
  const valid = toZoneForm(texas);
  it.each([
    ['name', { name: ' ' }, 'nameRequired'],
    ['states', { states: [], zips: '' }, 'areaRequired'],
    ['zips', { zips: '75' }, 'zipInvalid'],
    ['baseFee', { baseFee: '' }, 'amountRequired'],
    ['baseFee', { baseFee: '1000.01' }, 'amountMax'],
    ['extraKg', { extraKg: '1.234' }, 'amountDecimals'],
    ['freeOver', { freeOver: '0' }, 'amountMin'],
    ['baseKg', { baseKg: '0' }, 'weightInvalid'],
    ['daysMin', { daysMin: '61' }, 'daysInvalid'],
    ['daysMax', { daysMin: '4', daysMax: '3' }, 'daysOrder'],
  ])('%s: %j', (field, patch, key) => {
    expect(parseZoneForm({ ...valid, ...patch }, false).errors).toEqual({ [field]: key });
  });

  it('reads kg and ZIP lists, and needs no area for the rest zone', () => {
    expect([parseKg('0.5'), parseKg('1000'), parseKg('1000.001'), parseKg('1,5')]).toEqual([
      500,
      1_000_000,
      null,
      null,
    ]);
    expect(splitZips('750, 751;752\n750')).toEqual(['750', '751', '752']);
    expect(parseZoneForm({ ...valid, states: [], zips: '' }, true).body).toMatchObject({
      states: [],
      zipPrefixes: [],
      baseFeeMinor: 599,
      freeOverMinor: null,
    });
  });
});

describe('ShippingView', () => {
  it('lists the zones; the rest zone has no Delete', async () => {
    await open();
    expect(screen.getByText('TX · ZIP 750')).toBeInTheDocument();
    expect(
      screen.getByText(/\$7\.99 up to 1 kg · \$1\.50 per extra kg · free from \$75\.00 · 2–5 days/),
    ).toBeInTheDocument();
    expect(screen.getByText('Not delivered')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Rest of USA' })).toBeNull();
  });

  it('previews zone, fee and days with the rule of checkout (plan/50 section 3)', async () => {
    await open();
    type('ZIP code', '10001');
    type('Weight (kg)', '3.2');
    expect(screen.getByText('Rest of USA: $12.49, 2–5 days')).toBeInTheDocument();
    type('Items ($)', '80');
    expect(screen.getByText('Rest of USA: free instead of $12.49, 2–5 days')).toBeInTheDocument();
    type('ZIP code', '75001');
    expect(screen.getByText('Texas: $8.99, 1–3 days')).toBeInTheDocument();
    type('ZIP code', '7');
    expect(screen.getByText('Enter a 5-digit ZIP code.')).toBeInTheDocument();
  });

  it('creates a zone once on a double click', async () => {
    let finish: (z: ShippingZoneView) => void = () => undefined;
    vi.mocked(createZone).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Add zone' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    expect(within(dialog).getByText('Enter a name.')).toBeInTheDocument();
    expect(createZone).not.toHaveBeenCalled();
    type('Name', 'West');
    fireEvent.click(within(dialog).getByRole('button', { name: 'CA' }));
    type('Base fee ($)', '9.99');
    fireEvent.click(save);
    fireEvent.click(save);
    expect(createZone).toHaveBeenCalledTimes(1);
    expect(createZone).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'West',
        states: ['CA'],
        baseFeeMinor: 999,
        baseWeightG: 1000,
      }),
    );
    if (texas) finish(texas);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The answer goes into the list, which is not loaded again.
    expect(getShipping).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('Texas')).toHaveLength(1);
  });

  it.each([
    [
      'names the area and zone in the way',
      new AdminApiError('ZONE_AREA_TAKEN', 409, {
        errors: [{ field: 'HI', rule: 'taken', message: 'Islands' }],
      }),
      'Already in another zone: HI (Islands). An area can be in one zone only.',
    ],
    ['stale', new AdminApiError('CONFLICT', 409), /Someone else changed this/],
    ['offline', new AdminApiError('OFFLINE', 0), /You are offline/],
    ['server error', new AdminApiError('INTERNAL', 500), 'Could not save. Please try again.'],
  ])('keeps the input after a failed save: %s', async (_name, err, message) => {
    vi.mocked(updateZone).mockRejectedValue(err);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Texas' }));
    await screen.findByRole('dialog');
    type('Name', 'Big Texas');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Big Texas');
    expect(updateZone).toHaveBeenCalledWith(
      texas?.id,
      expect.objectContaining({ expectedUpdatedAt: AT }),
    );
  });

  it('deletes with undo', async () => {
    vi.mocked(deleteZone).mockResolvedValue();
    if (texas) vi.mocked(restoreZone).mockResolvedValue(texas);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Texas' }));
    expect(screen.queryByRole('button', { name: 'Edit Texas' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(restoreZone).toHaveBeenCalledWith(texas?.id));
  });

  it('saves the settings only when they changed and are valid', async () => {
    vi.mocked(updateShippingSettings).mockResolvedValue({
      ...view.settings,
      defaultWeightG: 750,
      updatedAt: '2026-12-16T11:00:00.000Z',
    });
    await open();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    type('Default weight (kg)', 'x');
    expect(save).toBeDisabled();
    type('Default weight (kg)', '0.75');
    fireEvent.click(save);
    await waitFor(() =>
      expect(updateShippingSettings).toHaveBeenCalledWith({
        returnPickupMinor: 499,
        defaultWeightG: 750,
        // SH4b: the screen sends the label limit too (unchanged here).
        labelMaxMinor: 5000,
        expectedUpdatedAt: AT,
      }),
    );
  });

  it('sets the label limit: at least $0.01, in cents (plan/50 SH-T43)', async () => {
    vi.mocked(updateShippingSettings).mockResolvedValue({ ...view.settings, labelMaxMinor: 7550 });
    await open();
    expect(screen.getByLabelText('Most a carrier label may cost ($)')).toHaveValue('50.00');
    const save = screen.getByRole('button', { name: 'Save' });
    type('Most a carrier label may cost ($)', '0');
    expect(screen.getByText('Enter at least $0.01.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    type('Most a carrier label may cost ($)', '75.50');
    fireEvent.click(save);
    await waitFor(() =>
      expect(updateShippingSettings).toHaveBeenCalledWith(
        expect.objectContaining({ labelMaxMinor: 7550 }),
      ),
    );
  });

  it('shows why it could not load and tries again', async () => {
    vi.mocked(getShipping).mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    renderAdmin(<ShippingView locale="en" />);
    expect(await screen.findByText('Could not load the shipping zones.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByRole('button', { name: 'Edit Texas' })).toBeInTheDocument();
  });

  describe('Delivered by (plan/50 SH-T29, SH-T54)', () => {
    const carrier = () => screen.getByRole('radio', { name: /^Carrier/ });
    const staff = () => screen.getByRole('radio', { name: /^Our delivery staff/ });

    it('without a carrier: Carrier is off with the reason; an old zone keeps own staff', async () => {
      if (texas) vi.mocked(updateZone).mockResolvedValue(texas);
      await open();
      expect(screen.queryByText('By carrier')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Texas' }));
      await screen.findByRole('dialog');
      expect(staff()).toBeChecked();
      expect(carrier()).toBeDisabled();
      expect(
        screen.getByText('No carrier is set up yet, so this zone cannot be delivered by carrier.'),
      ).toBeInTheDocument();
      type('Name', 'Big Texas');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(updateZone).toHaveBeenCalledWith(
          texas?.id,
          expect.objectContaining({ way: 'own_staff' }),
        ),
      );
    });

    it('with a carrier: the way is saved and shown in the list', async () => {
      vi.mocked(getShipping).mockResolvedValue({ ...view, carrierAvailable: true });
      if (texas) vi.mocked(updateZone).mockResolvedValue({ ...texas, way: 'carrier' });
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Texas' }));
      await screen.findByRole('dialog');
      fireEvent.click(carrier());
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(updateZone).toHaveBeenCalledWith(
          texas?.id,
          expect.objectContaining({ way: 'carrier' }),
        ),
      );
    });

    it('a carrier zone stays editable when the carrier is switched off', async () => {
      const carrierView = { ...view, zones: [{ ...view.zones[0]!, way: 'carrier' as const }] };
      vi.mocked(getShipping).mockResolvedValue(carrierView);
      await open();
      expect(screen.getByText('By carrier')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Texas' }));
      await screen.findByRole('dialog');
      expect(carrier()).toBeChecked();
      expect(carrier()).not.toBeDisabled();
    });

    it('names the reason when the API refuses the carrier', async () => {
      vi.mocked(getShipping).mockResolvedValue({ ...view, carrierAvailable: true });
      vi.mocked(updateZone).mockRejectedValue(new AdminApiError('CARRIER_NOT_AVAILABLE', 409));
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Texas' }));
      await screen.findByRole('dialog');
      fireEvent.click(carrier());
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(
        await screen.findByText('No carrier is set up, so a zone cannot be delivered by carrier.'),
      ).toBeInTheDocument();
      expect(carrier()).toBeChecked();
    });
  });
});
