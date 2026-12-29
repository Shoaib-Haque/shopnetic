import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Category } from '@shopnetic/contracts';
import { adminApi, AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import { triggerIntersection } from '@/test/intersection-observer';
import { CategoryList } from './category-list';

vi.mock('@/features/catalog/tax/api', () => ({
  listTaxCodes: vi.fn(async () => [
    { id: 'txcd_30011000', name: 'Clothing & Footwear', description: 'Clothing' },
    { id: 'txcd_99999999', name: 'General - Tangible Goods', description: 'Goods' },
  ]),
}));
vi.mock('@/features/admin-api/client', async () => {
  const actual = await vi.importActual<typeof import('@/features/admin-api/client')>(
    '@/features/admin-api/client',
  );
  return { ...actual, adminApi: vi.fn() };
});

const PATHNAME = '/en/x7f2k9t3m1qp/catalog/categories';
// per-test control over what `useSearchParams()` returns on mount —
// reassigned (not mutated) in `beforeEach`, and the mock factory re-reads
// this binding on every call rather than capturing one instance.
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  usePathname: () => PATHNAME,
  useSearchParams: () => mockSearchParams,
}));

const mockedAdminApi = vi.mocked(adminApi);

/** minimal Category fixture — only the fields the list actually renders vary. */
function cat(id: string, name: string): Category {
  return {
    id,
    parentId: null,
    slug: id,
    name: { en: name },
    path: id,
    depth: 1,
    position: 0,
    isActive: true,
    brandRequirement: 'optional',
    taxCode: null,
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const GENERIC_ERROR = 'Something went wrong. Please try again.';
const LIST_LOAD_ERROR = 'Couldn’t load the list.';
const OFFLINE_ERROR = 'You appear to be offline. Check your connection and try again.';

let replaceStateSpy: ReturnType<typeof vi.spyOn>;

function openRowMenu(index = 0): void {
  const trigger = screen.getAllByRole('button', { name: 'More actions' })[index]!;
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
}

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  mockedAdminApi.mockReset();
  replaceStateSpy.mockRestore();
});

describe('CategoryList error states', () => {
  it('shows the error line alone on a failed first load — never stacked on the empty state', async () => {
    mockedAdminApi.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500)); // #1 mount GET

    renderAdmin(<CategoryList />);

    expect(await screen.findByText(LIST_LOAD_ERROR)).toBeInTheDocument();
    expect(screen.queryByText('No categories yet.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('retries loading the tree when clicking try again on load error', async () => {
    mockedAdminApi.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500)); // #1 mount GET
    mockedAdminApi.mockResolvedValueOnce([cat('c1', 'Root Cat')]); // #2 retry GET

    renderAdmin(<CategoryList />);

    expect(await screen.findByText(LIST_LOAD_ERROR)).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /try again/i });
    fireEvent.click(retryBtn);

    await screen.findAllByText('Root Cat');
  });

  it('keeps the rows on screen when a background resync fails after a successful mutation', async () => {
    // queued strictly in call order: mount GET, DELETE, resync GET. `doDelete`'s
    // `finally { resync() }` fires the third call the instant the delete settles,
    // with no chance to queue mid-test — so every mock for this test goes in up
    // front, not interleaved with `await`s.
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount
      .mockResolvedValueOnce(undefined) // #2 delete succeeds
      .mockRejectedValueOnce(new AdminApiError('INTERNAL', 500)); // #3 resync fails

    renderAdmin(<CategoryList />);
    // jsdom doesn't apply the responsive `hidden md:block` classes, so both the
    // desktop tree and the mobile card list render at once — "Alpha" appears
    // twice. Real browsers show exactly one; `findAllByText` is the honest
    // query here, not a workaround for a product bug.
    await screen.findAllByText('Alpha');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await screen.findByText(/deleted/i);

    // let the resync's rejected promise settle before asserting on its outcome
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
  });

  it('offline delete: shows the offline toast only, list stays intact (not the error line)', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount
      .mockRejectedValueOnce(new AdminApiError('OFFLINE', 0)) // #2 delete fails offline
      .mockRejectedValueOnce(new AdminApiError('OFFLINE', 0)); // #3 resync also fails offline

    renderAdmin(<CategoryList />);
    // jsdom doesn't apply the responsive `hidden md:block` classes, so both the
    // desktop tree and the mobile card list render at once — "Alpha" appears
    // twice. Real browsers show exactly one; `findAllByText` is the honest
    // query here, not a workaround for a product bug.
    await screen.findAllByText('Alpha');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    expect(await screen.findByText(OFFLINE_ERROR)).toBeInTheDocument();
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
  });

  it('the Active switch toggles by clicking its label text, not just the switch itself — the 2026-09-18 fix', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount
      .mockResolvedValueOnce({ ...cat('a', 'Alpha'), isActive: false }) // #2 PATCH
      .mockResolvedValueOnce([{ ...cat('a', 'Alpha'), isActive: false }]); // #3 resync

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Edit category');

    const activeSwitch = dialog.getByRole('switch', { name: /active/i });
    expect(activeSwitch).toHaveAttribute('aria-checked', 'true');

    // click the *label*, not the switch control itself — a real `<label>`
    // wrapping a real `<button role="switch">` forwards the click
    // natively, same as it already did for the plain checkbox this
    // replaced. Scoped to the dialog — "Active" is also a status badge
    // elsewhere in the list.
    fireEvent.click(dialog.getByText('Active').closest('label')!);
    expect(activeSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Category “Alpha” saved.')).toBeInTheDocument();
    expect(mockedAdminApi).toHaveBeenNthCalledWith(
      2,
      '/categories/a',
      expect.objectContaining({ body: expect.objectContaining({ isActive: false }) }),
    );
  });

  it('deleting an already-deleted row shows a calm "already deleted" toast, not the generic error — the 2026-09-18 fix', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount
      .mockRejectedValueOnce(new AdminApiError('NOT_FOUND', 404)) // #2 DELETE — someone else beat this tab to it
      .mockResolvedValueOnce([]); // #3 resync

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    expect(await screen.findByText('“Alpha” was already deleted.')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
    // the stale row itself must also disappear from this tab, not just
    // the toast appear — `doDelete`'s `finally` already resyncs regardless
    // of outcome, so this is a regression guard, not a fix in itself.
    await waitFor(() => expect(screen.queryByText('Alpha')).not.toBeInTheDocument());
  });

  it('restoring an already-restored row shows a calm "already restored" toast, not the generic error — the 2026-09-18 fix', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount (live tree)
      .mockResolvedValueOnce([]) // #2 tab-switch tree reload (pre-existing, unrelated)
      .mockResolvedValueOnce({
        data: [{ ...cat('z', 'Zulu'), archivedAt: '2026-01-01T00:00:00.000Z' }],
        meta: {},
      }) // #3 Archived tab flat page
      .mockResolvedValueOnce([]) // #4 breadcrumb-pool GET (status=all) — the 2026-09-18 fix
      .mockRejectedValueOnce(new AdminApiError('NOT_FOUND', 404)) // #5 POST restore — already restored elsewhere
      // #6/#7: resync() always fires now (moved to `finally`, the
      // 2026-09-18 fix found live) — it refreshes *both* the tree
      // (`load`) and, since we're on the Archived/flat tab, the flat
      // page (`flatRefresh`) too, in that order.
      .mockResolvedValueOnce([]) // #6 resync's tree reload
      .mockResolvedValueOnce({ data: [], meta: {} }); // #7 resync's flat refresh (archived, now empty)

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));

    expect(await screen.findByText('“Zulu” was already restored.')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Zulu')).not.toBeInTheDocument());
  });

  it('restoring from the Archived tab does not blank the rest of the list while it resyncs — the 2026-09-18 fix', async () => {
    // before this fix, `resync()`'s flat side used `flatList.retry` (clears
    // `items` + shows the skeleton before refetching) instead of
    // `flatList.refresh` (swaps the page in, never blanks) — every
    // Archived/All-tab action had exactly the flash-then-reload Brand's
    // list was fixed for on 2026-09-17; Category's flat view just never
    // got the same fix, since its primary surface (the tree) was already
    // correct via a separate mechanism.
    let resolveFlatRefresh: (v: unknown) => void = () => {};
    const flatRefreshPromise = new Promise((resolve) => {
      resolveFlatRefresh = resolve;
    });

    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount (live tree)
      .mockResolvedValueOnce([]) // #2 tab-switch tree reload
      .mockResolvedValueOnce({
        data: [
          { ...cat('z', 'Zulu'), archivedAt: '2026-01-01T00:00:00.000Z' },
          { ...cat('y', 'Yankee'), archivedAt: '2026-01-01T00:00:00.000Z' },
        ],
        meta: {},
      }) // #3 Archived tab flat page
      .mockResolvedValueOnce([]) // #4 breadcrumb-pool GET (status=all) — the 2026-09-18 fix
      .mockResolvedValueOnce({ ...cat('z', 'Zulu'), archivedAt: null }) // #5 POST restore — succeeds
      .mockResolvedValueOnce([]) // #6 resync's tree reload
      .mockImplementationOnce(() => flatRefreshPromise); // #7 resync's flat refresh — held open on purpose

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu');
    await screen.findAllByText('Yankee');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));

    // the restore itself has resolved (toast shown) and resync()'s flat
    // call is in flight but deliberately unresolved — `.retry` blanks
    // `items` synchronously the moment it's called, well before its own
    // fetch settles, so this is exactly the window that would catch it;
    // `.refresh` must leave Yankee on screen here.
    await screen.findByText('Category “Zulu” restored.');
    expect(screen.getAllByText('Yankee').length).toBeGreaterThan(0);

    resolveFlatRefresh({
      data: [{ ...cat('y', 'Yankee'), archivedAt: '2026-01-01T00:00:00.000Z' }],
      meta: {},
    });
    await waitFor(() => expect(screen.queryByText('Zulu')).not.toBeInTheDocument());
    expect(screen.getAllByText('Yankee').length).toBeGreaterThan(0);
  });
});

describe('CategoryList flat/paginated views (Archived, All, search)', () => {
  it('switching to Archived fetches a paginated flat page instead of the tree’s load-all', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      // switching tabs also re-triggers the tree's own (unpaginated, unrelated
      // to what's shown) reload — pre-existing behavior, unchanged by this feature
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ data: [cat('z', 'Zulu')], meta: {} }) // Archived tab GET — flat, raw envelope
      .mockResolvedValueOnce([]); // breadcrumb-pool GET (status=all) — the 2026-09-18 fix

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu');
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('editing a category from the flat/all view patches the row in place — no flat-page resync, no skeleton flash', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: {} }) // #2 flat page 1
      // no separate breadcrumb-pool GET — `status` is already `all`, so it
      // reuses #1's `items` instead of firing an identical request
      .mockResolvedValueOnce([]) // #3 modal-open GET — the live active list (status !== 'active')
      .mockResolvedValueOnce(cat('a', 'Alpha Renamed')) // #4 PATCH /categories/a — a plain object
      .mockResolvedValueOnce([]); // #5 the tree's own background reload (unrelated to what's shown)

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Edit category');

    fireEvent.change(dialog.getByLabelText('Name (English)'), {
      target: { value: 'Alpha Renamed' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await screen.findByText('Category “Alpha Renamed” saved.');
    await screen.findAllByText('Alpha Renamed');
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(document.querySelector('.animate-pulse')).not.toBeInTheDocument();
    // the PATCH response already has the fresh data — patched straight into
    // the flat view, no extra flat-page fetch to re-fetch it (the 2026-09-29
    // fix; this also means an edit to a row loaded via scroll, past page 1,
    // no longer vanishes from view until scrolling back down re-fetches it).
    // Exactly 5 calls total — #5 is only the tree's own unrelated background
    // reload, not a flat-page resync.
    expect(mockedAdminApi).toHaveBeenCalledTimes(5);
  });

  it('New Category from the Archived tab still offers live categories as a parent — the 2026-09-18 fix', async () => {
    // On Archived, `items` (the tab's own data) holds only archived rows —
    // filtering those down to non-archived ones used to leave the parent
    // picker permanently empty. The fix fetches the active list separately
    // whenever the modal opens on a non-Active tab.
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      .mockResolvedValueOnce([]) // #2 the tree's own reload for the tab switch
      .mockResolvedValueOnce({ data: [cat('z', 'Zulu')], meta: {} }) // #3 Archived tab GET — flat
      .mockResolvedValueOnce([]) // #4 breadcrumb-pool GET (status=all) — the 2026-09-18 fix
      .mockResolvedValueOnce([cat('a', 'Alpha')]); // #5 modal-open GET — the live active list

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu');

    fireEvent.click(screen.getByRole('button', { name: 'New category' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('New category');

    fireEvent.click(dialog.getByRole('combobox', { name: 'Parent' }));
    expect(screen.getByRole('option', { name: 'Alpha' })).toBeInTheDocument();
  });

  it('the flat view resolves an ancestor breadcrumb even when the ancestor is not on the current page — the 2026-09-18 fix', async () => {
    // "Grandchild" is the only row on this page; "Root" and "Child" (its
    // ancestors) only exist in the separate, full-table breadcrumb-pool
    // fetch — before the fix, the breadcrumb pool fell back to the current
    // page's own rows, so an ancestor outside it silently dropped out of
    // the "in A › B" line instead of resolving.
    const root = { ...cat('root', 'Root'), path: 'root', depth: 1 };
    const child = { ...cat('child', 'Child'), path: 'root.child', depth: 2, parentId: 'root' };
    const grandchild = {
      ...cat('grandchild', 'Grandchild'),
      path: 'root.child.grandchild',
      depth: 3,
      parentId: 'child',
      archivedAt: '2026-01-01T00:00:00.000Z',
    };
    mockSearchParams = new URLSearchParams({ status: 'archived' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [grandchild], meta: {} }) // #2 Archived flat page — the leaf only
      .mockResolvedValueOnce([root, child, grandchild]); // #3 breadcrumb-pool GET (status=all) — has the ancestors

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Grandchild');

    expect(await screen.findByText('in Root › Child')).toBeInTheDocument();
  });

  it('viewing an archived row whose parent is also archived still shows that parent selected, not silently "— none (root) —" — found live', async () => {
    // "ArchChild" is the only row on this page; "ArchParent" (its parent,
    // also archived) only exists in the breadcrumb-pool fetch — before the
    // fix, the parent <select>'s active-only options never included an
    // archived parent, so its real (unmatched) value fell back to showing
    // the first option ("— none (root) —") as if selected.
    const archParent = {
      ...cat('arch-parent', 'ArchParent'),
      archivedAt: '2026-01-01T00:00:00.000Z',
    };
    const archChild = {
      ...cat('arch-child', 'ArchChild'),
      path: 'arch-parent.arch-child',
      depth: 2,
      parentId: 'arch-parent',
      archivedAt: '2026-01-01T00:00:00.000Z',
    };
    mockSearchParams = new URLSearchParams({ status: 'archived' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [archChild], meta: {} }) // #2 Archived flat page — the child only
      .mockResolvedValueOnce([archParent, archChild]); // #3 breadcrumb-pool GET (status=all) — has the parent

    renderAdmin(<CategoryList />);
    await screen.findAllByText('ArchChild');

    // opening the modal on a non-active tab also fetches the live-only
    // parent-picker list (the Phase 1 fix) — empty here since this test is
    // only exercising the *display* of the current (archived) parent.
    mockedAdminApi.mockResolvedValueOnce([]); // #4 modal-open GET — the live active list

    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'View' }));
    await screen.findByText('Category (archived)');

    // View mode disables the trigger — a disabled Select can't be opened to
    // inspect its option list the way a disabled native <select> still could,
    // so the meaningful check here is what's actually visibly displayed.
    expect(screen.getByRole('combobox', { name: 'Parent' })).toHaveTextContent('ArchParent');
  });

  it('a search query is answered server-side, not filtered client-side over the tree’s rows', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      .mockResolvedValueOnce({ data: [cat('b', 'Bravo')], meta: {} }) // #2 search GET — whatever the server says, trusted as-is
      .mockResolvedValueOnce([]); // #3 breadcrumb-pool GET (status=all) — the 2026-09-18 fix

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    fireEvent.change(screen.getByPlaceholderText('Search categories…'), {
      target: { value: 'anything' },
    });
    // "Bravo" has no obvious relation to "anything" — this only renders if
    // the result came from the mocked server response, not a client-side
    // token match against the (unrelated) tree data already on screen
    expect(await screen.findAllByText('Bravo', {}, { timeout: 2000 })).not.toHaveLength(0);
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('a link with status/q already in it pre-fills the tab and search box, and fetches that view on mount', async () => {
    mockSearchParams = new URLSearchParams({ status: 'archived' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own load, unconditional
      .mockResolvedValueOnce({ data: [cat('z', 'Zulu')], meta: {} }) // #2 Archived flat GET
      .mockResolvedValueOnce([]); // #3 breadcrumb-pool GET (status=all) — the 2026-09-18 fix

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Zulu');

    expect(screen.getByRole('button', { name: 'Archived' })).toHaveClass('bg-muted');
  });

  it('an unrecognized status in the URL falls back to Live (the "active" status value) rather than crashing or sticking', async () => {
    mockSearchParams = new URLSearchParams({ status: 'not-a-real-status' });
    mockedAdminApi.mockResolvedValueOnce([cat('a', 'Alpha')]);

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    expect(screen.getByRole('button', { name: 'Live' })).toHaveClass('bg-muted');
  });

  it('switching status tabs replaces the URL (not push, so tab-switching never piles up history)', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      .mockResolvedValueOnce([]) // #2 the tree's own reload for the tab switch
      .mockResolvedValueOnce({ data: [cat('z', 'Zulu')], meta: {} }) // #3 Archived flat GET
      .mockResolvedValueOnce([]); // #4 breadcrumb-pool GET (status=all) — the 2026-09-18 fix

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    replaceStateSpy.mockClear(); // drop the mount-time no-op replace

    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu');

    expect(replaceStateSpy).toHaveBeenLastCalledWith(
      window.history.state,
      '',
      `${PATHNAME}?status=archived`,
    );
  });

  it('typing a search query replaces the URL once the debounce settles', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      .mockResolvedValueOnce({ data: [cat('b', 'Bravo')], meta: {} }) // #2 search GET
      .mockResolvedValueOnce([]); // #3 breadcrumb-pool GET (status=all) — the 2026-09-18 fix

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    replaceStateSpy.mockClear();

    fireEvent.change(screen.getByPlaceholderText('Search categories…'), {
      target: { value: 'bravo' },
    });
    await screen.findAllByText('Bravo', {}, { timeout: 2000 });

    expect(replaceStateSpy).toHaveBeenLastCalledWith(
      window.history.state,
      '',
      `${PATHNAME}?q=bravo`,
    );
  });

  it('scrolling the sentinel into view on a flat page appends the next page', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount GET — the active tree
      .mockResolvedValueOnce([]) // the tree's own reload for the tab switch (see test above)
      .mockResolvedValueOnce({ data: [cat('z1', 'Zulu1')], meta: { nextCursor: 'c1' } }) // Archived page 1
      .mockResolvedValueOnce([]) // breadcrumb-pool GET (status=all) — the 2026-09-18 fix
      .mockResolvedValueOnce({ data: [cat('z2', 'Zulu2')], meta: {} }); // Archived page 2

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findAllByText('Zulu1');

    const sentinel = screen.getByTestId('scroll-sentinel');
    act(() => triggerIntersection(sentinel));
    await screen.findAllByText('Zulu2');
  });
});

/**
 * A no-op `dataTransfer` stand-in: `onDrop` reads the dragged id from React
 * state (`dragId`, set in `onDragStart`), never from `dataTransfer.getData` —
 * so this only needs to accept the writes (`effectAllowed`, `dropEffect`,
 * `setData`) the handlers make, not actually store/retrieve anything.
 */
function fakeDataTransfer(): DataTransfer {
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    files: { length: 0, item: () => null, [Symbol.iterator]: function* () {} } as FileList,
    items: {
      length: 0,
      add: () => null,
      clear: () => {},
      remove: () => {},
      [Symbol.iterator]: function* () {},
    } as DataTransferItemList,
    types: [],
    setData: () => {},
    getData: () => '',
    clearData: () => {},
    setDragImage: () => {},
  } as DataTransfer;
}

describe('CategoryList drag-reorder rollback', () => {
  beforeEach(() => {
    // drag is gated on `(pointer: fine)` (category-list.tsx `canDrag`); the
    // global stub in vitest.setup.ts returns `matches: false` for everything,
    // so this suite needs its own override.
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(pointer: fine)',
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    );
  });

  it('a failed drag-reorder rolls the tree back and shows an error toast — the moved row does not stay reparented', async () => {
    // #1 mount, #2 the drop's POST /reorder (fails). #3 is the post-failure
    // background resync applyMove's `finally` always fires — left forever
    // pending so it can't be what restores the tree; the assertion below
    // must be catching the `catch` block's own `setItems(snapshot)`, not a
    // lucky race with the resync's response landing first.
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha'), cat('b', 'Bravo')])
      .mockRejectedValueOnce(new AdminApiError('INTERNAL', 500))
      .mockImplementationOnce(() => new Promise(() => {}));

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    const rowA = document.querySelector('[data-cat-row="a"]');
    const rowB = document.querySelector('[data-cat-row="b"]');
    if (!rowA || !rowB) throw new Error('expected both rows to render');
    const originalLevel = rowA.getAttribute('aria-level');

    // drag A onto B. jsdom's `getBoundingClientRect` is a zero rect, so the
    // before/inside/after split (`(clientY - top) / height`) resolves to
    // `NaN` — the handler's `<0.3`/`>0.7` checks both fail, landing on
    // 'inside' (nest A under B). A deterministic, valid drop target; no need
    // to mock layout for this.
    const dataTransfer = fakeDataTransfer();
    fireEvent.dragStart(rowA, { dataTransfer });
    fireEvent.dragOver(rowB, { dataTransfer });
    fireEvent.drop(rowB, { dataTransfer });

    // optimistic apply is synchronous (`setItems` runs before the `await
    // reorderCategories(...)` line) — observable immediately, no waitFor.
    expect(document.querySelector('[data-cat-row="a"]')?.getAttribute('aria-level')).not.toBe(
      originalLevel,
    );

    // the POST rejects → rollback + error toast
    expect(await screen.findByText(GENERIC_ERROR)).toBeInTheDocument();
    expect(document.querySelector('[data-cat-row="a"]')?.getAttribute('aria-level')).toBe(
      originalLevel,
    );
  });

  it('a drag-reorder whose target vanished shows the reloaded-list toast, not an error — the 2026-09-18 fix', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha'), cat('b', 'Bravo')])
      .mockRejectedValueOnce(new AdminApiError('NOT_FOUND', 404))
      .mockResolvedValue([cat('a', 'Alpha'), cat('b', 'Bravo')]);

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    const rowA = document.querySelector('[data-cat-row="a"]');
    const rowB = document.querySelector('[data-cat-row="b"]');
    if (!rowA || !rowB) throw new Error('expected both rows to render');

    const dataTransfer = fakeDataTransfer();
    fireEvent.dragStart(rowA, { dataTransfer });
    fireEvent.dragOver(rowB, { dataTransfer });
    fireEvent.drop(rowB, { dataTransfer });

    expect(await screen.findByText('The category list changed — reloaded.')).toBeInTheDocument();
    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
  });
});

describe('CategoryList — deep link from Audit Log (?status=all&highlight=categoryId) — fetches the target directly by id', () => {
  it('shows the pinned target immediately, before the rest of the flat list has finished loading', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'z' });
    let resolveFlatPage1!: (v: { data: Category[]; meta: object }) => void;
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockReturnValueOnce(new Promise((resolve) => (resolveFlatPage1 = resolve))) // #2 flat page 1 — held open
      .mockResolvedValueOnce(cat('z', 'Zulu')); // #3 direct GET — resolves fast
    // no separate breadcrumb-pool GET — `status` is already `all`, so it
    // reuses `items` (#1) instead of firing an identical request

    renderAdmin(<CategoryList />);
    // the pinned row shows even though the flat page is still pending — it
    // used to be gated behind the same loading skeleton as the rest of the
    // list, most noticeable here of all four lists (found live 2026-09-29;
    // `CategoryListSkeleton`'s own doc comment has the full reasoning)
    await screen.findAllByText('Zulu');
    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');
    expect(document.querySelector('.animate-pulse')).not.toBeInTheDocument();

    resolveFlatPage1({ data: [cat('a', 'Alpha')], meta: {} });
    await screen.findAllByText('Alpha');
  });

  it('pins the target as the first row with a light tint, even when it was already loaded on the first page', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'z' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha'), cat('z', 'Zulu')], meta: {} }) // #2 flat page 1 — has the target
      .mockResolvedValueOnce(cat('z', 'Zulu')); // #3 direct GET /categories/z — same row
    // no separate breadcrumb-pool GET — `status` is already `all`

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Zulu');
    await waitFor(() =>
      expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5'),
    );

    // pinned once — unlike Brand/Option Types/Staff, Category's mobile
    // `CategoryCards` doesn't carry `data-cat-row` at all, so a single
    // match here is the correct no-duplicate signal for this list; its
    // own natural spot in the loaded page is filtered out, not shown again
    expect(document.querySelectorAll('[data-cat-row="z"]')).toHaveLength(1);
  });

  it('pins the target as the first row with a light tint when it is not on the first page', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'z' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: {} }) // #2 flat page 1 — no target
      .mockResolvedValueOnce(cat('z', 'Zulu')); // #3 direct GET /categories/z — a plain object, not `{data, meta}`
    // no separate breadcrumb-pool GET — `status` is already `all`

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Zulu');

    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');
    // a plain GET by id — no cursor, no page-walk, no `raw: true`; `priority:
    // 'high'` so this one row doesn't queue behind Category's bulkier
    // tree/flat/breadcrumb fetches on a busy mount (2026-09-30 fix)
    expect(mockedAdminApi).toHaveBeenNthCalledWith(3, '/categories/z', { priority: 'high' });
  });

  it('stays pinned, never duplicated, once normal pagination organically loads the same target too', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'z' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: { nextCursor: 'c1' } }) // #2 flat page 1, more to come
      .mockResolvedValueOnce(cat('z', 'Zulu')) // #3 direct GET — pinned at top
      // no separate breadcrumb-pool GET — `status` is already `all`
      .mockResolvedValueOnce({ data: [cat('z', 'Zulu')], meta: {} }); // #4 flat page 2 — its natural spot

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Zulu');
    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');

    const sentinel = screen.getByTestId('scroll-sentinel');
    act(() => triggerIntersection(sentinel));
    // page 2 (which naturally contains the target too) has landed once the
    // sentinel — rendered only while `hasMore` — disappears
    await waitFor(() => expect(screen.queryByTestId('scroll-sentinel')).not.toBeInTheDocument());

    // still pinned once — the copy that just loaded into its natural spot
    // is filtered out, not shown a second time
    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');
    expect(document.querySelectorAll('[data-cat-row="z"]')).toHaveLength(1);
  });

  it('editing the pinned deep-link target patches its pinned copy too', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'z' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // #1 mount GET — the tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: {} }) // #2 flat page 1 — no target
      .mockResolvedValueOnce(cat('z', 'Zulu')) // #3 direct GET — pinned at top
      // no separate breadcrumb-pool GET — `status` is already `all`
      .mockResolvedValueOnce([]) // #4 modal-open GET — the live active list (status !== 'active')
      .mockResolvedValueOnce(cat('z', 'Zulu Renamed')) // #5 PATCH /categories/z
      .mockResolvedValueOnce([]); // #6 the tree's own background reload

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Zulu');
    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');

    // the pinned row is the first row of the flat table
    openRowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Edit category');

    fireEvent.change(dialog.getByLabelText('Name (English)'), {
      target: { value: 'Zulu Renamed' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await screen.findByText('Category “Zulu Renamed” saved.');
    await screen.findAllByText('Zulu Renamed');
    expect(screen.queryByText('Zulu')).not.toBeInTheDocument();
    expect(document.querySelector('[data-cat-row="z"]')).toHaveClass('bg-primary/5');
  });

  it('a stale/invalid highlight id fails quietly — nothing pinned, no crash', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all', highlight: 'nope' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: {} }) // flat page 1
      .mockRejectedValueOnce(new AdminApiError('NOT_FOUND', 404)); // direct GET — no such category
    // no separate breadcrumb-pool GET — `status` is already `all`

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');
    await waitFor(() => expect(mockedAdminApi).toHaveBeenCalledTimes(3));

    expect(document.querySelector('[data-cat-row="a"]')).not.toHaveClass('bg-primary/5');
  });

  it('without a highlight param, nothing is pinned and no direct fetch happens', async () => {
    mockSearchParams = new URLSearchParams({ status: 'all' });
    mockedAdminApi
      .mockResolvedValueOnce([]) // tree's own unconditional load
      .mockResolvedValueOnce({ data: [cat('a', 'Alpha')], meta: {} }); // flat page
    // no separate breadcrumb-pool GET — `status` is already `all`

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    expect(document.querySelector('[data-cat-row="a"]')).not.toHaveClass('bg-primary/5');
    expect(mockedAdminApi).toHaveBeenCalledTimes(2);
  });
});

describe('CategoryList row menu actions', () => {
  it('opens 3-dots menu showing all 4 actions, and opens Options dialog on selecting Options', async () => {
    mockedAdminApi
      .mockResolvedValueOnce([cat('a', 'Alpha')]) // #1 mount (active tree)
      .mockResolvedValueOnce([]) // options mappings
      .mockResolvedValueOnce([]) // option types
      .mockResolvedValueOnce([]); // value sets

    renderAdmin(<CategoryList />);
    await screen.findAllByText('Alpha');

    openRowMenu();

    // Verify all four items are present in the expected order: Edit, Options, Add sub-category, Delete
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((el) => el.textContent?.trim())).toEqual([
      'Edit',
      'Options',
      'Add sub-category',
      'Delete',
    ]);

    // Select "Options"
    fireEvent.click(screen.getByRole('menuitem', { name: 'Options' }));

    // Expect Options dialog to open
    expect(await screen.findByText('Options & attributes — “Alpha”')).toBeInTheDocument();
  });

  it('renders without crashing when a category row has a null path from the API', async () => {
    const nullPathRow: Omit<Category, 'path'> & { path: string | null } = {
      ...cat('c1', 'Null Path Cat'),
      path: null,
    };
    mockedAdminApi.mockResolvedValueOnce([nullPathRow]);

    renderAdmin(<CategoryList />);

    expect(await screen.findAllByText('Null Path Cat')).not.toHaveLength(0);
  });
});
