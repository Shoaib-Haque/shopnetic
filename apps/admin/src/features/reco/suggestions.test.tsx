import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type {
  AdminRecoHiddenProduct,
  AdminRecoLookupResponse,
  AdminRecoRailSetting,
} from '@shopnetic/contracts';
import type { AsyncMultiSelectOption } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import {
  getHidden,
  getJobRuns,
  getRecoSettings,
  hideProduct,
  listHidden,
  lookupProduct,
  setRecoRail,
  unhideProduct,
} from './api';
import { SuggestionsView } from './suggestions-view';

vi.mock('./api', () => ({
  getRecoSettings: vi.fn(),
  setRecoRail: vi.fn(),
  listHidden: vi.fn(),
  getHidden: vi.fn(),
  hideProduct: vi.fn(),
  unhideProduct: vi.fn(),
  lookupProduct: vi.fn(),
  getJobRuns: vi.fn(),
}));
// The search box itself is AsyncMultiSelect (tested in @shopnetic/ui): here a button picks a product.
vi.mock('./product-pick', () => ({
  ProductPick: ({
    id,
    onChange,
    disabled,
  }: {
    id: string;
    onChange: (p: AsyncMultiSelectOption | null) => void;
    disabled?: boolean;
  }) => (
    <button
      id={id}
      type="button"
      disabled={disabled}
      onClick={() => onChange({ id: PRODUCT, label: 'Blue Mug' })}
    >
      pick
    </button>
  ),
}));
const { notifySaved, notifyError } = vi.hoisted(() => ({
  notifySaved: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock('@shopnetic/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@shopnetic/ui')>();
  return { ...ui, notify: { ...ui.notify, saved: notifySaved, error: notifyError } };
});

const id = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PRODUCT = id(1);
const V1 = '2026-12-20T10:00:00.000Z';
const V2 = '2026-12-23T10:00:00.000Z';
const setting = (
  rail: AdminRecoRailSetting['rail'],
  patch: Partial<AdminRecoRailSetting> = {},
) => ({
  rail,
  enabled: true,
  updatedAt: V1,
  updatedByName: null,
  ...patch,
});
const hidden = (
  n: number,
  patch: Partial<AdminRecoHiddenProduct> = {},
): AdminRecoHiddenProduct => ({
  productId: id(n),
  title: { en: `Product ${n}` },
  slug: `product-${n}`,
  note: `Note ${n}`,
  hiddenAt: V1,
  hiddenByName: 'admin@test.local',
  ...patch,
});
const offline = () => new AdminApiError('OFFLINE', 0);
const setOnline = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });

function show(props: Partial<Parameters<typeof SuggestionsView>[0]> = {}) {
  return renderAdmin(
    <SuggestionsView
      locale="en"
      basePath="x7f2k9t3m1qp"
      canManage
      canReconcile
      targetId={null}
      {...props}
    />,
  );
}

beforeEach(() => {
  setOnline(true);
  vi.mocked(getRecoSettings).mockResolvedValue({
    rails: [
      setting('bought_together'),
      setting('trending', { enabled: false, updatedByName: 'boss@test.local' }),
    ],
  });
  vi.mocked(listHidden).mockResolvedValue({ items: [hidden(2)], nextCursor: null });
  vi.mocked(getJobRuns).mockResolvedValue({ runs: [], openIssues: 0 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const switchFor = (name: string) => screen.getByRole('switch', { name });
/** The stubbed picker of a section (its name comes from the field label). */
const pick = (section: string) =>
  fireEvent.click(
    within(screen.getByRole('region', { name: section })).getByRole('button', { name: 'Product' }),
  );

describe('Rail switches (E1, E4)', () => {
  it('turns a rail off with the version it was read with', async () => {
    vi.mocked(setRecoRail).mockResolvedValue(
      setting('bought_together', { enabled: false, updatedAt: V2, updatedByName: 'me@test.local' }),
    );
    show();
    await screen.findByText('Frequently bought together');
    expect(screen.getByText(/Changed by boss@test.local/)).toBeInTheDocument();
    fireEvent.click(switchFor('Frequently bought together'));
    fireEvent.click(switchFor('Frequently bought together'));
    await waitFor(() =>
      expect(notifySaved).toHaveBeenCalledWith('Frequently bought together is off.'),
    );
    expect(setRecoRail).toHaveBeenCalledTimes(1);
    expect(setRecoRail).toHaveBeenCalledWith('bought_together', {
      enabled: false,
      expectedUpdatedAt: V1,
    });
    expect(switchFor('Frequently bought together')).toHaveAttribute('aria-checked', 'false');
  });

  it('someone else changed it → says so and reloads the switches', async () => {
    vi.mocked(setRecoRail).mockRejectedValue(new AdminApiError('CONFLICT', 409));
    show();
    await screen.findByText('Frequently bought together');
    fireEvent.click(switchFor('Trending'));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        'Someone else changed this switch. The list was reloaded; please try again.',
      ),
    );
    await waitFor(() => expect(getRecoSettings).toHaveBeenCalledTimes(2));
  });

  it('a Service Admin sees the switches but cannot change them; no hide form', async () => {
    show({ canManage: false });
    await screen.findByText('Frequently bought together');
    expect(switchFor('Frequently bought together')).toBeDisabled();
    expect(
      screen.getByText('You can see the switches; an admin can change them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide from suggestions' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Show Product 2/ })).toBeNull();
  });

  it('offline: switches and the hide button are off with the offline line', async () => {
    setOnline(false);
    show();
    await screen.findByText('Frequently bought together');
    expect(switchFor('Frequently bought together')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Hide from suggestions' })).toBeDisabled();
    expect(
      screen.getAllByText('You are offline. Connect to the internet and try again.').length,
    ).toBeGreaterThan(0);
  });

  it('a failed first load shows a retry, offline its own line', async () => {
    vi.mocked(getRecoSettings).mockRejectedValueOnce(offline());
    show();
    const section = await screen.findByRole('region', { name: 'Rail switches' });
    await within(section).findByText('You are offline. Connect to the internet and try again.');
    fireEvent.click(within(section).getByRole('button', { name: 'Try again' }));
    await within(section).findByText('Frequently bought together');
  });
});

describe('Hidden products (E2)', () => {
  it('lists who hid what and why', async () => {
    show();
    expect(await screen.findByText('Note 2')).toBeInTheDocument();
    expect(screen.getByText(/Hidden by admin@test.local/)).toBeInTheDocument();
  });

  it('needs a product and a 3 to 500 character note before sending', async () => {
    show();
    await screen.findByText('Note 2');
    fireEvent.click(screen.getByRole('button', { name: 'Hide from suggestions' }));
    expect(await screen.findByText('Choose a product.')).toBeInTheDocument();
    expect(screen.getByText('Write 3 to 500 characters.')).toBeInTheDocument();
    pick('Hidden products');
    fireEvent.change(screen.getByLabelText('Why (staff only)'), { target: { value: ' ab ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide from suggestions' }));
    expect(screen.getByText('Write 3 to 500 characters.')).toBeInTheDocument();
    expect(hideProduct).not.toHaveBeenCalled();
  });

  it('hides once on a double click and puts the product at the top', async () => {
    vi.mocked(hideProduct).mockResolvedValue(
      hidden(1, { title: { en: 'Blue Mug' }, note: 'Recalled' }),
    );
    show();
    await screen.findByText('Note 2');
    pick('Hidden products');
    fireEvent.change(screen.getByLabelText('Why (staff only)'), {
      target: { value: ' Recalled ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hide from suggestions' }));
    fireEvent.click(screen.getByRole('button', { name: /Hid/ }));
    await waitFor(() =>
      expect(notifySaved).toHaveBeenCalledWith('Blue Mug is hidden from suggestions.'),
    );
    expect(hideProduct).toHaveBeenCalledTimes(1);
    expect(hideProduct).toHaveBeenCalledWith({ productId: PRODUCT, note: 'Recalled' });
    const rows = within(screen.getByRole('region', { name: 'Hidden products' })).getAllByRole(
      'listitem',
    );
    expect(rows[0]).toHaveTextContent('Recalled');
    expect(screen.getByLabelText('Why (staff only)')).toHaveValue('');
  });

  it('already hidden → says so', async () => {
    vi.mocked(hideProduct).mockRejectedValue(new AdminApiError('RECO_ALREADY_HIDDEN', 409));
    show();
    await screen.findByText('Note 2');
    pick('Hidden products');
    fireEvent.change(screen.getByLabelText('Why (staff only)'), { target: { value: 'Recalled' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide from suggestions' }));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith('This product is already hidden.'),
    );
  });

  it('shows a product again and drops the row', async () => {
    vi.mocked(unhideProduct).mockResolvedValue({ productId: id(2) });
    show();
    await screen.findByText('Note 2');
    fireEvent.click(screen.getByRole('button', { name: 'Show Product 2 in suggestions again' }));
    await waitFor(() =>
      expect(notifySaved).toHaveBeenCalledWith('Product 2 shows in suggestions again.'),
    );
    expect(screen.queryByText('Note 2')).toBeNull();
    expect(screen.getByText('No hidden products.')).toBeInTheDocument();
  });

  it('?target= pins that product first with a tint', async () => {
    vi.mocked(listHidden).mockResolvedValue({ items: [hidden(2), hidden(3)], nextCursor: null });
    vi.mocked(getHidden).mockResolvedValue(hidden(3));
    show({ targetId: id(3) });
    await waitFor(() => expect(getHidden).toHaveBeenCalledWith(id(3)));
    const section = screen.getByRole('region', { name: 'Hidden products' });
    await waitFor(() =>
      expect(within(section).getAllByRole('listitem')[0]).toHaveTextContent('Note 3'),
    );
    expect(within(section).getAllByRole('listitem')[0]).toHaveClass('bg-primary/5');
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('Why is this suggested? (E3)', () => {
  const lookup: AdminRecoLookupResponse = {
    product: { productId: PRODUCT, title: { en: 'Blue Mug' }, slug: 'blue-mug' },
    hidden: true,
    rails: [
      {
        rail: 'bought_together',
        enabled: true,
        used: 'also_bought',
        fallback: true,
        titleParams: {},
        steps: [
          { source: 'bought_together', candidates: 2, usable: 2, titleParams: {} },
          { source: 'also_bought', candidates: 4, usable: 4, titleParams: {} },
        ],
        products: [{ productId: id(5), title: 'Saucer', slug: 'saucer', evidence: 7 }],
      },
      {
        rail: 'best_in_category',
        enabled: true,
        used: null,
        fallback: false,
        titleParams: { category: { en: 'Kitchen' } },
        steps: [
          {
            source: 'best_in_category',
            candidates: 1,
            usable: 1,
            titleParams: { category: { en: 'Kitchen' } },
          },
          {
            source: 'best_in_parent_category',
            candidates: 2,
            usable: 2,
            titleParams: { category: { en: 'Home' } },
          },
        ],
        products: [],
      },
      {
        rail: 'also_viewed',
        enabled: false,
        used: null,
        fallback: false,
        titleParams: {},
        steps: [],
        products: [],
      },
    ],
  };

  it('shows each rail: steps, the list used and the reason per product', async () => {
    vi.mocked(lookupProduct).mockResolvedValue(lookup);
    show({ canManage: false });
    const section = await screen.findByRole('region', { name: 'Why is this suggested?' });
    pick('Why is this suggested?');
    expect(await within(section).findByText('Shown from also bought')).toBeInTheDocument();
    expect(lookupProduct).toHaveBeenCalledWith(PRODUCT);
    expect(
      within(section).getByText('1. bought together: 2 in the list, 2 usable'),
    ).toBeInTheDocument();
    expect(within(section).getByText('Also bought by 7 buyers')).toBeInTheDocument();
    expect(
      within(section).getByText('1. best sellers in Kitchen: 1 in the list, 1 usable'),
    ).toBeInTheDocument();
    // Each step is named with its own words: the parent step names the parent category.
    expect(
      within(section).getByText('2. best sellers in Home: 2 in the list, 2 usable'),
    ).toBeInTheDocument();
    expect(within(section).getByText('Not shown (fewer than 4 products)')).toBeInTheDocument();
    expect(within(section).getByText('Switched off')).toBeInTheDocument();
    expect(
      within(section).getByText(/This product is hidden from suggestions/),
    ).toBeInTheDocument();
  });

  it('a product that no longer exists says so', async () => {
    vi.mocked(lookupProduct).mockRejectedValue(new AdminApiError('NOT_FOUND', 404));
    show();
    const section = await screen.findByRole('region', { name: 'Why is this suggested?' });
    pick('Why is this suggested?');
    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'This product no longer exists.',
    );
  });
});

describe('Last job runs (RC-T20)', () => {
  it('lists runs with rows per kind, failures and open issues', async () => {
    vi.mocked(getJobRuns).mockResolvedValue({
      runs: [
        {
          id: id(9),
          job: 'nightly',
          startedAt: '2026-12-23T03:30:00.000Z',
          finishedAt: '2026-12-23T03:30:12.000Z',
          counts: { bought_together: 0, similar_product: 39 },
          failed: ['also_viewed'],
        },
      ],
      openIssues: 1,
    });
    show();
    const section = await screen.findByRole('region', { name: 'Last job runs' });
    expect(await within(section).findByText('Nightly pairs')).toBeInTheDocument();
    expect(within(section).getByText('12 s')).toBeInTheDocument();
    expect(within(section).getByText('Similar products: 39')).toBeInTheDocument();
    expect(within(section).getByText('Also viewed failed (old rows kept)')).toBeInTheDocument();
    expect(within(section).getByText(/1 open issue/)).toBeInTheDocument();
    expect(
      within(section).getByRole('link', { name: 'Open the reconciliation list' }),
    ).toHaveAttribute('href', '/en/x7f2k9t3m1qp/payments/reconciliation');
  });

  it('no runs yet; no link without payment:reconcile', async () => {
    vi.mocked(getJobRuns).mockResolvedValue({ runs: [], openIssues: 2 });
    show({ canReconcile: false });
    const section = await screen.findByRole('region', { name: 'Last job runs' });
    expect(await within(section).findByText('No runs yet.')).toBeInTheDocument();
    expect(within(section).queryByRole('link')).toBeNull();
  });
});
